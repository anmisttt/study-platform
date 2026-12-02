#!/usr/bin/env python3
"""Operate the local Raft cluster: start, crash, partition, read and write."""
import argparse
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import time

import grpc

try:
    import raft_pb2
    import raft_pb2_grpc
except ModuleNotFoundError:
    sys.exit(
        "raft_pb2 not found. Generate the gRPC stubs from raft.proto first:\n"
        "  python -m grpc_tools.protoc -I. --python_out=. --grpc_python_out=. raft.proto"
    )

ROOT = os.path.dirname(os.path.abspath(__file__))
CLUSTER = os.path.join(ROOT, "cluster.json")
DATA = os.path.join(ROOT, "data")
LOGS = os.path.join(ROOT, "logs")
RUN = os.path.join(ROOT, "run")
BASE_PORT = 50051


def cluster():
    if not os.path.exists(CLUSTER):
        sys.exit("no cluster.json; run: python raftctl.py up")
    with open(CLUSTER) as handle:
        return json.load(handle)["nodes"]


def write_cluster(count):
    nodes = {f"node{i}": f"127.0.0.1:{BASE_PORT + i - 1}" for i in range(1, count + 1)}
    with open(CLUSTER, "w") as handle:
        json.dump({"nodes": nodes}, handle, indent=2)
    return nodes


def admin(address):
    channel = grpc.insecure_channel(address)
    return raft_pb2_grpc.AdminStub(channel), channel


def status(node_id, timeout=0.5):
    """Status of one node, or None when it is down or unreachable."""
    stub, channel = admin(cluster()[node_id])
    try:
        return stub.Status(raft_pb2.StatusRequest(), timeout=timeout)
    except grpc.RpcError:
        return None
    finally:
        channel.close()


def status_all():
    return {node_id: status(node_id) for node_id in cluster()}


def leaders(reports=None):
    reports = status_all() if reports is None else reports
    return [r for r in reports.values() if r is not None and r.role == "leader"]


def wait_up(node_id, timeout=10.0):
    """Wait for one node's Admin service to answer after it was spawned."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if status(node_id) is not None:
            return True
        time.sleep(0.1)
    return False


def wait_leader(timeout=6.0):
    """Return the status of a settled leader, or None if none appears in time."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        found = leaders()
        if len(found) == 1:
            return found[0]
        time.sleep(0.1)
    return None


def wait_leader_in(group, timeout=8.0):
    """Leader elected inside one side of a partition, ignoring leaders outside it."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        found = [r for r in leaders() if r.id in group]
        if len(found) == 1:
            return found[0]
        time.sleep(0.1)
    return None


def pid_path(node_id):
    return os.path.join(RUN, f"{node_id}.pid")


def is_running(node_id):
    path = pid_path(node_id)
    if not os.path.exists(path):
        return False
    with open(path) as handle:
        pid = int(handle.read().strip())
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True


def port_free(address):
    host, port = address.rsplit(":", 1)
    with socket.socket() as probe:
        probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind((host, int(port)))
            return True
        except OSError:
            return False


def spawn(node_id, nodes, heartbeat, timeout_ms):
    for directory in (DATA, LOGS, RUN):
        os.makedirs(directory, exist_ok=True)
    data_dir = os.path.join(DATA, node_id)
    command = [
        sys.executable, os.path.join(ROOT, "node.py"),
        "--id", node_id,
        "--listen", nodes[node_id],
        "--data-dir", data_dir,
        "--heartbeat-ms", str(heartbeat),
        "--election-timeout-ms", str(timeout_ms),
    ]
    for peer, address in nodes.items():
        if peer != node_id:
            command += ["--peer", f"{peer}={address}"]
    log = open(os.path.join(LOGS, f"{node_id}.log"), "a")
    process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT)
    with open(pid_path(node_id), "w") as handle:
        handle.write(str(process.pid))
    return process.pid


def stop(node_id, sig=signal.SIGKILL):
    path = pid_path(node_id)
    if not os.path.exists(path):
        return False
    with open(path) as handle:
        pid = int(handle.read().strip())
    try:
        os.kill(pid, sig)
    except ProcessLookupError:
        print(f"{node_id} was already down", file=sys.stderr)
    os.remove(path)
    return True


def set_links(node_id, blocked):
    stub, channel = admin(cluster()[node_id])
    try:
        stub.SetLinks(raft_pb2.LinksRequest(blocked=sorted(blocked)), timeout=1.0)
    except grpc.RpcError as error:
        print(f"{node_id}: {error.code().name}", file=sys.stderr)
    finally:
        channel.close()


def partition(groups):
    nodes = set(cluster())
    for group in groups:
        others = sorted(nodes - set(group))
        for node_id in group:
            set_links(node_id, [p for p in others])


def heal():
    for node_id in cluster():
        set_links(node_id, [])


def submit_to(node_id, command, timeout=1.0):
    """Ask one specific node to accept a command. Returns the reply, or None if down."""
    stub, channel = admin(cluster()[node_id])
    try:
        return stub.Submit(raft_pb2.SubmitRequest(command=command), timeout=timeout)
    except grpc.RpcError:
        return None
    finally:
        channel.close()


def committed_on(node_id, index):
    report = status(node_id)
    return report is not None and report.commit_index >= index


def wait_committed(node_id, index, timeout=2.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if committed_on(node_id, index):
            return True
        time.sleep(0.05)
    return False


def submit_through(node_id, command, timeout=6.0):
    """Submit to one node and wait for that node to commit. Returns the index."""
    reply = submit_to(node_id, command)
    if reply is None or not reply.ok:
        return None
    return reply.index if wait_committed(node_id, reply.index, timeout) else None


def submit(command, timeout=8.0):
    """Send a command to whichever node can commit it. Returns the committed index."""
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        for node_id in cluster():
            index = submit_through(node_id, command, timeout=1.5)
            if index is not None:
                return index
        time.sleep(0.1)
    return None


def cmd_up(args):
    existing = None
    if os.path.exists(CLUSTER):
        with open(CLUSTER) as handle:
            existing = len(json.load(handle)["nodes"])
    if args.fresh:
        if existing is not None:
            for node_id in cluster():
                stop(node_id)
        for directory in (DATA, LOGS, RUN):
            shutil.rmtree(directory, ignore_errors=True)
    elif existing is not None and existing != args.nodes:
        sys.exit(
            f"cluster.json has {existing} members but --nodes is {args.nodes}. "
            "Changing the member set needs a new cluster: rerun with --fresh."
        )
    nodes = write_cluster(args.nodes)
    for node_id, address in nodes.items():
        if is_running(node_id):
            print(f"{node_id} already running")
            continue
        if not port_free(address):
            sys.exit(
                f"{address} is already in use, so {node_id} cannot start. "
                "An earlier cluster is still running: stop it with "
                "`python raftctl.py down`, or recreate the container."
            )
        pid = spawn(node_id, nodes, args.heartbeat_ms, args.election_timeout_ms)
        print(f"{node_id} started on {address} (pid {pid})")
    for node_id in nodes:
        if not wait_up(node_id):
            sys.exit(f"{node_id} did not come up; see logs/{node_id}.log")
    leader = wait_leader()
    print(f"leader: {leader.id} (term {leader.term})" if leader else "no leader yet")


def cmd_down(args):
    for node_id in cluster():
        if stop(node_id):
            print(f"{node_id} stopped")


def cmd_kill(args):
    if stop(args.node):
        print(f"{args.node} killed")


def cmd_start(args):
    nodes = cluster()
    if args.node not in nodes:
        sys.exit(f"unknown node: {args.node}")
    if is_running(args.node):
        sys.exit(f"{args.node} is already running; kill it first")
    pid = spawn(args.node, nodes, args.heartbeat_ms, args.election_timeout_ms)
    print(f"{args.node} restarted (pid {pid})")


def cmd_status(args):
    print(f"{'node':8} {'role':10} {'term':>5} {'leader':8} {'commit':>7} {'log':>5}  blocked")
    for node_id, report in status_all().items():
        if report is None:
            print(f"{node_id:8} {'down':10} {'-':>5} {'-':8} {'-':>7} {'-':>5}")
            continue
        print(
            f"{report.id:8} {report.role:10} {report.term:>5} "
            f"{report.leader_id or '-':8} {report.commit_index:>7} {len(report.log):>5}  "
            f"{','.join(report.blocked) or '-'}"
        )


def cmd_partition(args):
    groups = [group.split(",") for group in args.groups]
    members = [node_id for group in groups for node_id in group]
    unknown = sorted(set(members) - set(cluster()))
    if unknown:
        sys.exit(f"unknown nodes: {', '.join(unknown)}")
    if len(members) != len(set(members)):
        sys.exit("a node cannot be on both sides of a partition")
    partition(groups)
    print("partitioned: " + " | ".join(",".join(group) for group in groups))


def cmd_heal(args):
    heal()
    print("all links restored")


def cmd_put(args):
    index = submit(f"set {args.key} {args.value}")
    if index is None:
        sys.exit("not committed: no leader could commit the command")
    print(f"committed at index {index}")


def cmd_get(args):
    leader = wait_leader(timeout=2.0)
    if leader is None:
        sys.exit("no leader")
    print(leader.state.get(args.key, "<unset>"))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--heartbeat-ms", type=int, default=150)
    parser.add_argument("--election-timeout-ms", type=int, default=300)
    sub = parser.add_subparsers(dest="command", required=True)

    up = sub.add_parser("up", help="start the cluster")
    up.add_argument("--nodes", type=int, default=3)
    up.add_argument("--fresh", action="store_true", help="discard data and logs first")
    up.set_defaults(func=cmd_up)

    sub.add_parser("down", help="stop every node").set_defaults(func=cmd_down)
    sub.add_parser("status", help="show every node").set_defaults(func=cmd_status)
    sub.add_parser("heal", help="clear all partitions").set_defaults(func=cmd_heal)

    kill = sub.add_parser("kill", help="SIGKILL one node")
    kill.add_argument("node")
    kill.set_defaults(func=cmd_kill)

    start = sub.add_parser("start", help="restart one node from its persisted state")
    start.add_argument("node")
    start.set_defaults(func=cmd_start)

    part = sub.add_parser("partition", help="split the cluster, e.g. node1 node2,node3")
    part.add_argument("groups", nargs="+")
    part.set_defaults(func=cmd_partition)

    put = sub.add_parser("put", help="replicate a key through the leader")
    put.add_argument("key")
    put.add_argument("value")
    put.set_defaults(func=cmd_put)

    get = sub.add_parser("get", help="read a key from the leader's state machine")
    get.add_argument("key")
    get.set_defaults(func=cmd_get)

    args = parser.parse_args()
    args.func(args)


if __name__ == "__main__":
    main()
