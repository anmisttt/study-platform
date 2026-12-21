2-4

    def request_vote(self, req):
        """Handle a RequestVote RPC and return (term, vote_granted)."""
        if req.term < self.current_term:
            self.persist()
            return (self.current_term, False)
        
        if req.term > self.current_term:
            self.become_follower(req.term)

        if self.voted_for and self.voted_for != req.candidate_id:
            self.persist()
            return (self.current_term, False)
        
        if self.last_log_index() > req.last_log_index or self.last_log_term() > req.last_log_term:
            self.persist()
            return (self.current_term, False)
        
        self.voted_for = req.candidate_id
        self.persist()
        self.reset_deadline()
        return (self.current_term, True)


    def append_entries(self, req):
        """Handle an AppendEntries RPC and return (term, success)."""
        self.reset_deadline()
        if req.term < self.current_term:
            self.persist()
            return (self.current_term, False)

        if req.prev_log_index > self.last_log_index():
            self.persist()
            return (self.current_term, False)
        
        if req.prev_log_index > 0 and self.entry_at(req.prev_log_index)["term"] != req.prev_log_term:
            self.persist()
            return (self.current_term, False)

        index = req.prev_log_index
        is_matched = True
        for entry in req.entries:
            e = {"term": entry.term, "command": entry.command}
            if index < len(self.log):
                if self.log[index]["term"] != entry.term:
                    is_matched = False
                self.log[index] = e
            else:
                self.log.append(e)
            index += 1
        if not is_matched:
            self.log = self.log[:index]
        if req.leader_commit > self.commit_index:
            self.commit_index = max(self.commit_index, min(req.leader_commit, index))
        # self.current_term = req.term
        self.become_follower(req.term, req.leader_id)

        self.persist()
        return (self.current_term, True)

    def on_append_reply(self, peer, req, reply):
        """Apply a successful or failed AppendEntries reply to leader state."""
        if reply.success:
            self.next_index[peer] = req.prev_log_index + len(req.entries) + 1
            self.match_index[peer] = req.prev_log_index + len(req.entries)
            n = req.prev_log_index + len(req.entries)
            quorum = 1
            for p in self.match_index:
                if self.match_index[p] >= n:
                    quorum += 1
            if n > self.commit_index and quorum >= self.majority() and self.entry_at(n)["term"] == self.current_term:
                self.commit_index = n
        else:
            self.next_index[peer] = max(1, self.next_index[peer] - 1)
        self.persist()

5.
% docker compose exec -T lab python test_node.py
ok   test_stale_term_is_refused
ok   test_one_vote_per_term
ok   test_vote_refused_to_outdated_log
ok   test_append_from_new_leader_makes_follower
ok   test_append_refused_when_prev_entry_differs
ok   test_append_replaces_conflicting_tail
ok   test_append_resend_keeps_tail_and_caps_commit
ok   test_success_reply_advances_match_and_commit
ok   test_failed_reply_moves_next_index_back
ok   test_old_term_entry_commits_only_with_current_term_entry
10/10 unit tests passed
% docker compose exec -T lab python test_raft.py
--- test_election_safety
ok  test_election_safety
--- test_replication_and_log_matching
ok  test_replication_and_log_matching
--- test_committed_entry_survives_leader_crash
ok  test_committed_entry_survives_leader_crash
--- test_no_progress_without_quorum
ok  test_no_progress_without_quorum
--- test_lagging_follower_is_repaired
ok  test_lagging_follower_is_repaired
--- test_minority_partition_cannot_commit
ok  test_minority_partition_cannot_commit
--- test_restart_recovers_persisted_state
ok  test_restart_recovers_persisted_state
7/7 checks passed

6. % docker compose exec -T lab python raftctl.py up --nodes 3 --fresh

1797166254.023 node1 started on 127.0.0.1:50051 (pid 9868)
1797166254.025 node2 started on 127.0.0.1:50052 (pid 9869)
1797166254.027 node3 started on 127.0.0.1:50053 (pid 9870)
1797166254.486 leader: node1 (term 1)
% docker compose exec -T lab python raftctl.py put region eu

1797166259.523 committed at index 1
% docker compose exec -T lab python raftctl.py status

1797166263.007 node     role        term leader    commit   log  blocked
1797166263.019 node1    leader         1 node1          1     1  -
1797166263.019 node2    follower       1 node1          1     1  -
1797166263.019 node3    follower       1 node1          1     1  -
% docker compose exec -T lab python raftctl.py kill node1

% docker compose exec -T lab python raftctl.py status

1797166272.874 node     role        term leader    commit   log  blocked
1797166272.883 node1    down           - -              -     -
1797166272.884 node2    follower       2 node3          1     1  -
1797166272.884 node3    leader         2 node3          1     1  -
% docker compose exec -T lab python raftctl.py get region
1797166277.879 eu

% docker compose exec -T lab python raftctl.py status
1797166281.638 node     role        term leader    commit   log  blocked
1797166281.647 node1    down           - -              -     -
1797166281.647 node2    follower       2 node3          1     1  -
1797166281.647 node3    leader         2 node3          1     1  -

% docker compose exec -T lab python raftctl.py start node1

% docker compose exec -T lab python raftctl.py status

1797166289.606 node     role        term leader    commit   log  blocked
1797166289.615 node1    leader         3 node1          0     1  -
1797166289.615 node2    follower       3 node1          1     1  -
1797166289.615 node3    follower       3 node1          1     1  -
% docker compose exec -T lab python raftctl.py status

1797166310.433 node     role        term leader    commit   log  blocked
1797166310.445 node1    leader         3 node1          0     1  -
1797166310.445 node2    follower       3 node1          1     1  -
1797166310.445 node3    follower       3 node1          1     1  -
% docker compose exec -T lab python raftctl.py partition node1 node2,node3
% docker compose exec -T lab python raftctl.py status
1797166371.389 node     role        term leader    commit   log  blocked
1797166371.398 node1    leader         3 node1          2     2  node2,node3
1797166371.398 node2    follower       4 node3          2     2  node1
1797166371.398 node3    leader         4 node3          2     2  node1
% docker compose exec -T lab python raftctl.py put region us
1797166383.398 committed at index 3
% docker compose exec -T lab python raftctl.py status       
1797166386.266 node     role        term leader    commit   log  blocked
1797166386.277 node1    leader         3 node1          2     3  node2,node3
1797166386.277 node2    follower       4 node3          3     3  node1
1797166386.277 node3    leader         4 node3          3     3  node1
% docker compose exec -T lab python raftctl.py get region
no leader
% docker compose exec -T lab python raftctl.py heal
1797166433.130 all links restored
% docker compose exec -T lab python raftctl.py status
1797166441.259 node     role        term leader    commit   log  blocked
1797166441.268 node1    follower       4 node3          3     3  -
1797166441.268 node2    follower       4 node3          3     3  -
1797166441.268 node3    leader         4 node3          3     3  -
% docker compose exec -T lab python raftctl.py get region
1797166447.770 us

commit went to node1 and it's commit count has been increased, after healing, this state was propagated to second half of the cluster and get region returned us.

8.
% docker compose exec -T lab python raftctl.py up --nodes 5 --fresh
1797166542.108 node1 started on 127.0.0.1:50051 (pid 16810)
1797166542.110 node2 started on 127.0.0.1:50052 (pid 16811)
1797166542.111 node3 started on 127.0.0.1:50053 (pid 16812)
1797166542.112 node4 started on 127.0.0.1:50054 (pid 16813)
1797166542.113 node5 started on 127.0.0.1:50055 (pid 16814)
1797166542.588 leader: node2 (term 1)
% docker compose exec -T lab python raftctl.py put region eu
1797166557.698 committed at index 1
% docker compose exec -T lab python raftctl.py kill node1

% docker compose exec -T lab python raftctl.py kill node2

% docker compose exec -T lab python raftctl.py put region us
1797166578.118 committed at index 2
% docker compose exec -T lab python raftctl.py kill node3

% docker compose exec -T lab python raftctl.py put region ap
not committed: no leader could commit the command
% docker compose exec -T lab python raftctl.py status
1797166600.485 node     role        term leader    commit   log  blocked
1797166600.498 node1    down           - -              -     -
1797166600.498 node2    down           - -              -     -
1797166600.498 node3    down           - -              -     -
1797166600.498 node4    candidate     43 -              2     2  -
1797166600.498 node5    follower      43 -              2     2  -

9. a candidate whose log is behind must be refused because it has stale log, it must be previous leader recovered from a failure and it's log shouldn't override other committed mesages. 
why a leader may not treat an entry from an earlier term as committed just because a majority stores it - because leader which sent it could fail right after sending it to followers but before committing.
isolated leader can try to send rpc requests but can't answer to other node rpc requests.
commit index of restarted node became 0 until it synced with other nodex by appendEntries rpc call and update it's current index which is stored in-memory.
in our case part with majority (node2, node3) functioned normally and had newer term (4) and commit (3) while node1 was left in the term 3 and commit 2.
with 3 members quorum was 2 nodes and with 5 members quorum was 3.
