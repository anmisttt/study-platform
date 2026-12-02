#!/usr/bin/env python3
"""One Raft server: gRPC endpoint, persistent state, election and replication timers."""
import argparse
import json
import logging
import os
import random
import sys
import threading
import time
from concurrent import futures

import grpc

try:
    import raft_pb2
    import raft_pb2_grpc
except ModuleNotFoundError:
    sys.exit(
        "raft_pb2 not found. Generate the gRPC stubs from raft.proto first:\n"
        "  python -m grpc_tools.protoc -I. --python_out=. --grpc_python_out=. raft.proto"
    )

RPC_TIMEOUT = 0.25


class Node:
    def __init__(self, node_id, peers, data_dir, heartbeat, timeout_base):
        self.id = node_id
        self.peers = peers
        self.data_dir = data_dir
        self.heartbeat = heartbeat
        self.timeout_base = timeout_base

        self.lock = threading.RLock()
        self.stopped = threading.Event()

        self.current_term = 0
        self.voted_for = None
        self.log = []

        self.commit_index = 0
        self.last_applied = 0
        self.role = "follower"
        self.leader_id = ""
        self.state = {}
        self.next_index = {}
        self.match_index = {}
        self.blocked = set()
        self.stubs = {}

        os.makedirs(self.data_dir, exist_ok=True)
        self._load()
        self.deadline = 0.0
        self.reset_deadline()

    # ------------------------------------------------------------------
    # Implement these three methods. Everything else is already wired up.
    # ------------------------------------------------------------------

    def request_vote(self, req):
        """Handle a RequestVote RPC and return (term, vote_granted)."""
        raise NotImplementedError("implement: RequestVote receiver")

    def append_entries(self, req):
        """Handle an AppendEntries RPC and return (term, success)."""
        raise NotImplementedError("implement: AppendEntries receiver")

    def on_append_reply(self, peer, req, reply):
        """Apply a successful or failed AppendEntries reply to leader state."""
        raise NotImplementedError("implement: leader reply handling")

    # ------------------------------------------------------------------
    # Log and state helpers
    # ------------------------------------------------------------------

    def last_log_index(self):
        return len(self.log)

    def last_log_term(self):
        return self.log[-1]["term"] if self.log else 0

    def term_at(self, index):
        """Term of the entry at a one-based index, 0 for index 0, None past the end."""
        if index == 0:
            return 0
        if 1 <= index <= len(self.log):
            return self.log[index - 1]["term"]
        return None

    def entry_at(self, index):
        return self.log[index - 1]

    def truncate_from(self, index):
        """Drop the entry at a one-based index and everything after it."""
        del self.log[index - 1:]

    def majority(self):
        return (len(self.peers) + 1) // 2 + 1

    def become_follower(self, term):
        if term > self.current_term:
            self.current_term = term
            self.voted_for = None
            self.leader_id = ""
            self.persist()
        if self.role != "follower":
            self.event("role_change", role="follower", term=self.current_term)
        self.role = "follower"

    def reset_deadline(self):
        self.deadline = time.monotonic() + random.uniform(
            self.timeout_base, 2 * self.timeout_base
        )

    def apply_committed(self):
        with self.lock:
            while self.commit_index > self.last_applied:
                self.last_applied += 1
                command = self.entry_at(self.last_applied)["command"]
                parts = command.split(" ", 2)
                if len(parts) == 3 and parts[0] == "set":
                    self.state[parts[1]] = parts[2]
                self.event("applied", index=self.last_applied, command=command)

    # ------------------------------------------------------------------
    # Durable state
    # ------------------------------------------------------------------

    @property
    def state_path(self):
        return os.path.join(self.data_dir, "state.json")

    @property
    def links_path(self):
        return os.path.join(self.data_dir, "links.json")

    def persist(self):
        """Write currentTerm, votedFor and the log to disk before any RPC reply."""
        payload = {
            "current_term": self.current_term,
            "voted_for": self.voted_for,
            "log": self.log,
        }
        tmp = self.state_path + ".tmp"
        with open(tmp, "w") as handle:
            json.dump(payload, handle)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, self.state_path)

    def _load(self):
        if os.path.exists(self.state_path):
            with open(self.state_path) as handle:
                saved = json.load(handle)
            self.current_term = saved["current_term"]
            self.voted_for = saved["voted_for"]
            self.log = saved["log"]
        if os.path.exists(self.links_path):
            with open(self.links_path) as handle:
                self.blocked = set(json.load(handle))

    def save_links(self):
        with open(self.links_path, "w") as handle:
            json.dump(sorted(self.blocked), handle)

    def event(self, event, **fields):
        record = {
            "ts": round(time.time(), 3),
            "node": self.id,
            "role": self.role,
            "term": self.current_term,
            "event": event,
        }
        record.update(fields)
        print(json.dumps(record), flush=True)

    # ------------------------------------------------------------------
    # Outbound RPCs
    # ------------------------------------------------------------------

    def _send(self, peer, method, request):
        """One RPC over the long-lived channel to that peer, or None if it failed."""
        with self.lock:
            if peer in self.blocked:
                return None
            if peer not in self.stubs:
                channel = grpc.insecure_channel(self.peers[peer])
                self.stubs[peer] = raft_pb2_grpc.RaftStub(channel)
            stub = self.stubs[peer]
        try:
            return getattr(stub, method)(request, timeout=RPC_TIMEOUT)
        except grpc.RpcError as error:
            self.event("rpc_failed", peer=peer, method=method, code=error.code().name)
            return None

    # ------------------------------------------------------------------
    # Elections
    # ------------------------------------------------------------------

    def _election_loop(self):
        while not self.stopped.wait(0.02):
            with self.lock:
                if self.role == "leader" or time.monotonic() < self.deadline:
                    continue
                self._start_election()

    def _start_election(self):
        self.role = "candidate"
        self.current_term += 1
        self.voted_for = self.id
        self.leader_id = ""
        self.persist()
        self.reset_deadline()
        term = self.current_term
        request = raft_pb2.VoteRequest(
            term=term,
            candidate_id=self.id,
            last_log_index=self.last_log_index(),
            last_log_term=self.last_log_term(),
        )
        self.event("election_start", term=term)
        threading.Thread(
            target=self._gather_votes, args=(term, request), daemon=True
        ).start()

    def _gather_votes(self, term, request):
        granted = 1
        if granted >= self.majority():
            with self.lock:
                self._become_leader()
            return
        with futures.ThreadPoolExecutor(max_workers=len(self.peers)) as pool:
            pending = [pool.submit(self._send, peer, "RequestVote", request)
                       for peer in self.peers]
            for task in futures.as_completed(pending):
                reply = task.result()
                if reply is None:
                    continue
                with self.lock:
                    if reply.term > self.current_term:
                        self.become_follower(reply.term)
                        return
                    if self.role != "candidate" or self.current_term != term:
                        return
                    if reply.vote_granted:
                        granted += 1
                        if granted >= self.majority():
                            self._become_leader()
                            return

    def _become_leader(self):
        self.role = "leader"
        self.leader_id = self.id
        nxt = self.last_log_index() + 1
        self.next_index = {peer: nxt for peer in self.peers}
        self.match_index = {peer: 0 for peer in self.peers}
        self.event("became_leader", term=self.current_term)

    # ------------------------------------------------------------------
    # Replication
    # ------------------------------------------------------------------

    def _replication_loop(self):
        while not self.stopped.wait(self.heartbeat):
            requests = {}
            with self.lock:
                if self.role != "leader":
                    continue
                for peer in self.peers:
                    prev = self.next_index.get(peer, self.last_log_index() + 1) - 1
                    requests[peer] = raft_pb2.AppendRequest(
                        term=self.current_term,
                        leader_id=self.id,
                        prev_log_index=prev,
                        prev_log_term=self.term_at(prev) or 0,
                        entries=[raft_pb2.Entry(**e) for e in self.log[prev:]],
                        leader_commit=self.commit_index,
                    )
            for peer, request in requests.items():
                threading.Thread(
                    target=self._replicate, args=(peer, request), daemon=True
                ).start()

    def _replicate(self, peer, request):
        reply = self._send(peer, "AppendEntries", request)
        if reply is None:
            return
        with self.lock:
            if reply.term > self.current_term:
                self.become_follower(reply.term)
                return
            if self.role != "leader" or self.current_term != request.term:
                return
            self.on_append_reply(peer, request, reply)
        self.apply_committed()


class RaftService(raft_pb2_grpc.RaftServicer):
    def __init__(self, node):
        self.node = node

    def _dropped(self, sender, context):
        """A partitioned peer must not be answered, in either direction."""
        with self.node.lock:
            if sender in self.node.blocked:
                context.abort(grpc.StatusCode.UNAVAILABLE, "partitioned")

    def RequestVote(self, request, context):
        self._dropped(request.candidate_id, context)
        with self.node.lock:
            term, granted = self.node.request_vote(request)
            self.node.event(
                "vote_reply", candidate=request.candidate_id,
                candidate_term=request.term, granted=bool(granted),
            )
            return raft_pb2.VoteReply(term=term, vote_granted=granted)

    def AppendEntries(self, request, context):
        self._dropped(request.leader_id, context)
        with self.node.lock:
            term, success = self.node.append_entries(request)
            if not success:
                self.node.event(
                    "append_rejected", leader=request.leader_id,
                    leader_term=request.term, prev_log_index=request.prev_log_index,
                )
        self.node.apply_committed()
        return raft_pb2.AppendReply(term=term, success=success)


class AdminService(raft_pb2_grpc.AdminServicer):
    def __init__(self, node):
        self.node = node

    def Status(self, request, context):
        node = self.node
        with node.lock:
            return raft_pb2.StatusReply(
                id=node.id,
                role=node.role,
                term=node.current_term,
                leader_id=node.leader_id,
                commit_index=node.commit_index,
                last_applied=node.last_applied,
                log=[raft_pb2.Entry(**e) for e in node.log],
                blocked=sorted(node.blocked),
                state=dict(node.state),
            )

    def Submit(self, request, context):
        node = self.node
        with node.lock:
            if node.role != "leader":
                return raft_pb2.SubmitReply(
                    ok=False, leader_id=node.leader_id, error="not leader"
                )
            node.log.append({"term": node.current_term, "command": request.command})
            node.persist()
            index = node.last_log_index()
            node.event("submitted", index=index, command=request.command)
            return raft_pb2.SubmitReply(ok=True, leader_id=node.id, index=index)

    def SetLinks(self, request, context):
        node = self.node
        with node.lock:
            node.blocked = set(request.blocked)
            node.save_links()
            node.event("links_changed", blocked=sorted(node.blocked))
        return raft_pb2.LinksReply(ok=True)


def main():
    parser = argparse.ArgumentParser(description="Run one Raft node.")
    parser.add_argument("--id", required=True)
    parser.add_argument("--listen", required=True)
    parser.add_argument(
        "--peer", action="append", default=[], metavar="ID=HOST:PORT",
        help="repeat once per other cluster member",
    )
    parser.add_argument("--data-dir", required=True)
    parser.add_argument("--heartbeat-ms", type=int, default=150)
    parser.add_argument("--election-timeout-ms", type=int, default=300)
    args = parser.parse_args()

    # gRPC reports an exception raised inside a handler to this logger only.
    logging.basicConfig(level=logging.WARNING, format="%(message)s")

    peers = dict(entry.split("=", 1) for entry in args.peer)
    node = Node(
        args.id, peers, args.data_dir,
        args.heartbeat_ms / 1000.0, args.election_timeout_ms / 1000.0,
    )

    # gRPC turns on SO_REUSEPORT by default, which would let a second node for
    # the same id bind the same port and corrupt its persisted state.
    server = grpc.server(
        futures.ThreadPoolExecutor(max_workers=16),
        options=[("grpc.so_reuseport", 0)],
    )
    raft_pb2_grpc.add_RaftServicer_to_server(RaftService(node), server)
    raft_pb2_grpc.add_AdminServicer_to_server(AdminService(node), server)
    try:
        bound = server.add_insecure_port(args.listen)
    except RuntimeError:
        bound = 0
    if bound == 0:
        sys.exit(f"cannot bind {args.listen}: another node is still using that port")
    server.start()
    node.event("started", listen=args.listen, peers=sorted(peers))

    threading.Thread(target=node._election_loop, daemon=True).start()
    threading.Thread(target=node._replication_loop, daemon=True).start()
    server.wait_for_termination()


if __name__ == "__main__":
    main()
