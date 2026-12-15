#!/usr/bin/env python3
"""Unit tests for request_vote, append_entries and on_append_reply on a single node."""
import sys
import tempfile
import traceback

from node import Node

import raft_pb2


def load(data_dir, peers=("n2", "n3")):
    node = Node("n1", {p: "unused" for p in peers}, data_dir, 0.15, 0.3)
    node.event = lambda *args, **fields: None
    return node


def make_node(data_dir, term=0, log=(), role="follower", peers=("n2", "n3")):
    node = load(data_dir, peers)
    node.current_term = term
    node.log = [{"term": t, "command": c} for t, c in log]
    node.role = role
    return node


def make_leader(data_dir, term, log, peers=("n2", "n3")):
    node = make_node(data_dir, term, log, "leader", peers)
    node.leader_id = "n1"
    node.next_index = {p: len(log) + 1 for p in peers}
    node.match_index = {p: 0 for p in peers}
    return node


def entries(*pairs):
    return [raft_pb2.Entry(term=t, command=c) for t, c in pairs]


def log_of(node):
    return [(e["term"], e["command"]) for e in node.log]


def expect(actual, expected, rule):
    if actual != expected:
        raise AssertionError(f"{rule}\n  expected: {expected!r}\n  got:      {actual!r}")


def test_stale_term_is_refused(tmp):
    node = make_node(tmp, term=3, log=[(1, "set a 1")])
    vote = raft_pb2.VoteRequest(term=2, candidate_id="n2", last_log_index=5, last_log_term=2)
    expect(node.request_vote(vote), (3, False),
           "RequestVote from an older term returns (your term, False)")
    append = raft_pb2.AppendRequest(term=2, leader_id="n2", prev_log_index=0, prev_log_term=0,
                                    entries=entries((2, "set b 2")), leader_commit=0)
    deadline = node.deadline
    expect(node.append_entries(append), (3, False),
           "AppendEntries from an older term returns (your term, False)")
    expect(log_of(node), [(1, "set a 1")], "A refused AppendEntries leaves the log unchanged")
    expect(node.deadline, deadline,
           "A stale leader is not a live leader: refusing it must not restart the election timer")


def test_one_vote_per_term(tmp):
    node = make_node(tmp, term=1)
    first = raft_pb2.VoteRequest(term=2, candidate_id="n2", last_log_index=0, last_log_term=0)
    expect(node.request_vote(first), (2, True),
           "A candidate from a newer term with an equal log gets the vote, at its term")
    expect(node.voted_for, "n2", "voted_for records the candidate you voted for")
    expect(load(tmp).voted_for, "n2",
           "The vote is persisted, so a restarted node still remembers it")

    second = raft_pb2.VoteRequest(term=2, candidate_id="n3", last_log_index=0, last_log_term=0)
    expect(node.request_vote(second), (2, False),
           "A second candidate in the same term is refused")
    expect(node.request_vote(first), (2, True),
           "The same candidate asking again (a retried RPC) still gets the vote")

    node.deadline = 0
    third = raft_pb2.VoteRequest(term=3, candidate_id="n3", last_log_index=0, last_log_term=0)
    expect(node.request_vote(third), (3, True),
           "A newer term clears the old vote, so its candidate can get yours")
    expect(node.deadline > 0, True,
           "A granted vote counts as contact from a live candidate, so the election timer restarts")


def test_vote_compares_last_term_then_length(tmp):
    node = make_node(tmp, term=2, log=[(1, "set a 1"), (2, "set b 2")], role="leader")
    older_term = raft_pb2.VoteRequest(term=3, candidate_id="n2", last_log_index=9, last_log_term=1)
    expect(node.request_vote(older_term), (3, False),
           "Refuse a candidate whose last entry has an older term, even if its log is longer; "
           "the reply still carries the newer term you adopted")
    expect(node.role, "follower",
           "A leader that adopts a newer term becomes a follower, even when it refuses the vote")
    shorter = raft_pb2.VoteRequest(term=4, candidate_id="n3", last_log_index=1, last_log_term=2)
    expect(node.request_vote(shorter), (4, False),
           "Refuse a candidate with the same last term but a shorter log")
    newer_term = raft_pb2.VoteRequest(term=5, candidate_id="n2", last_log_index=1, last_log_term=3)
    expect(node.request_vote(newer_term), (5, True),
           "Grant a candidate whose last entry has a newer term, even if its log is shorter: "
           "compare last terms first and lengths only when those terms are equal")


def test_append_from_new_leader_makes_follower(tmp):
    node = make_node(tmp, term=3, role="candidate")
    heartbeat = raft_pb2.AppendRequest(term=3, leader_id="n2", prev_log_index=0, prev_log_term=0,
                                       entries=[], leader_commit=0)
    node.deadline = 0
    expect(node.append_entries(heartbeat), (3, True),
           "A heartbeat from a leader of your own term succeeds")
    expect(node.role, "follower", "A candidate that hears from a leader of its term becomes a follower")
    expect(node.leader_id, "n2", "leader_id names the sender")
    expect(node.deadline > 0, True,
           "A heartbeat from a live leader restarts the election timer")


def test_append_refused_when_prev_entry_differs(tmp):
    node = make_node(tmp, term=2, log=[(1, "set a 1")])
    missing = raft_pb2.AppendRequest(term=2, leader_id="n2", prev_log_index=2, prev_log_term=1,
                                     entries=entries((2, "set c 3")), leader_commit=0)
    expect(node.append_entries(missing), (2, False),
           "Refuse when you have no entry at prev_log_index")
    wrong_term = raft_pb2.AppendRequest(term=2, leader_id="n2", prev_log_index=1, prev_log_term=2,
                                        entries=entries((2, "set c 3")), leader_commit=0)
    expect(node.append_entries(wrong_term), (2, False),
           "Refuse when your entry at prev_log_index has a different term")
    newer = raft_pb2.AppendRequest(term=4, leader_id="n3", prev_log_index=2, prev_log_term=1,
                                   entries=entries((4, "set c 3")), leader_commit=0)
    expect(node.append_entries(newer), (4, False),
           "Adopt a newer leader's term before the prev_log_index check, so even a refusal "
           "replies with that term")
    expect(load(tmp).current_term, 4, "The adopted term is persisted")
    expect(log_of(node), [(1, "set a 1")], "A refused AppendEntries leaves the log unchanged")


def test_append_replaces_conflicting_tail(tmp):
    node = make_node(tmp, term=1, log=[(1, "set a 1"), (1, "set b 2"), (1, "set c 3")])
    request = raft_pb2.AppendRequest(term=2, leader_id="n2", prev_log_index=1, prev_log_term=1,
                                     entries=entries((2, "set x 9")), leader_commit=0)
    expect(node.append_entries(request), (2, True),
           "A newer-term leader whose prev entry matches gets success, at its term")
    expected = [(1, "set a 1"), (2, "set x 9")]
    expect(log_of(node), expected,
           "From the first conflicting index on, your entries are dropped and the leader's appended")
    expect(log_of(load(tmp)), expected, "The repaired log is persisted")


def test_append_resend_keeps_tail_and_caps_commit(tmp):
    node = make_node(tmp, term=1, log=[(1, "set a 1"), (1, "set b 2"), (1, "set c 3")])
    resend = raft_pb2.AppendRequest(term=1, leader_id="n2", prev_log_index=0, prev_log_term=0,
                                    entries=entries((1, "set a 1")), leader_commit=3)
    expect(node.append_entries(resend), (1, True), "A resent entry you already hold is accepted")
    expect(len(node.log), 3,
           "Entries that already match are kept, so a late or repeated request never shortens the log")
    # The leader vouched for index 1 only; index 2 and 3 may differ from the leader's log.
    expect(node.commit_index, 1,
           "commit_index becomes min(leader_commit, last index this request covers)")

    late = raft_pb2.AppendRequest(term=1, leader_id="n2", prev_log_index=0, prev_log_term=0,
                                  entries=[], leader_commit=0)
    expect(node.append_entries(late), (1, True), "A heartbeat from the current leader succeeds")
    expect(node.commit_index, 1,
           "commit_index never moves backwards, even when a heartbeat carries a lower leader_commit")


def test_success_reply_advances_match_and_commit(tmp):
    node = make_leader(tmp, term=2, log=[(2, "set a 1"), (2, "set b 2")])
    node.next_index["n2"] = 1
    request = raft_pb2.AppendRequest(term=2, leader_id="n1", prev_log_index=0, prev_log_term=0,
                                     entries=entries((2, "set a 1"), (2, "set b 2")),
                                     leader_commit=0)
    node.on_append_reply("n2", request, raft_pb2.AppendReply(term=2, success=True))
    expect(node.match_index["n2"], 2, "match_index = prev_log_index + number of entries sent")
    expect(node.next_index["n2"], 3, "next_index = match_index + 1")
    expect(node.commit_index, 2,
           "Leader + n2 store index 2 (2 of 3 nodes), and it is from the current term, so it commits")

    delayed = raft_pb2.AppendRequest(term=2, leader_id="n1", prev_log_index=0, prev_log_term=0,
                                     entries=entries((2, "set a 1")), leader_commit=0)
    node.on_append_reply("n2", delayed, raft_pb2.AppendReply(term=2, success=True))
    expect((node.match_index["n2"], node.next_index["n2"]), (2, 3),
           "A late success reply for a shorter request never moves match_index or next_index back")


def test_failed_reply_moves_next_index_back(tmp):
    node = make_leader(tmp, term=2, log=[(1, "set a 1"), (2, "set b 2")])
    request = raft_pb2.AppendRequest(term=2, leader_id="n1", prev_log_index=2, prev_log_term=2,
                                     entries=[], leader_commit=0)
    node.on_append_reply("n2", request, raft_pb2.AppendReply(term=2, success=False))
    moved = node.next_index["n2"]
    if not 1 <= moved < 3:
        raise AssertionError(
            "After a refusal next_index moves back (but never below 1) so the next "
            f"heartbeat retries an earlier prev_log_index\n  was 3, now {moved}")
    expect(node.commit_index, 0, "A refusal never commits anything")


def test_commit_is_highest_current_term_index_on_majority(tmp):
    node = make_leader(tmp, term=3, log=[(2, "set a 1")], peers=("n2", "n3", "n4", "n5"))
    old = raft_pb2.AppendRequest(term=3, leader_id="n1", prev_log_index=0, prev_log_term=0,
                                 entries=entries((2, "set a 1")), leader_commit=0)
    node.on_append_reply("n2", old, raft_pb2.AppendReply(term=3, success=True))
    node.on_append_reply("n3", old, raft_pb2.AppendReply(term=3, success=True))
    expect(node.commit_index, 0,
           "An entry from an earlier term is not committed by counting replicas (Raft paper, Figure 8)")

    node.log += [{"term": 3, "command": "set b 2"}, {"term": 3, "command": "set c 3"}]
    one = raft_pb2.AppendRequest(term=3, leader_id="n1", prev_log_index=1, prev_log_term=2,
                                 entries=entries((3, "set b 2")), leader_commit=0)
    node.on_append_reply("n2", one, raft_pb2.AppendReply(term=3, success=True))
    full = raft_pb2.AppendRequest(term=3, leader_id="n1", prev_log_index=0, prev_log_term=0,
                                  entries=entries((2, "set a 1"), (3, "set b 2"), (3, "set c 3")),
                                  leader_commit=0)
    node.on_append_reply("n4", full, raft_pb2.AppendReply(term=3, success=True))
    expect(node.commit_index, 2,
           "Commit the highest current-term index on a majority: leader, n2 and n4 hold index 2 "
           "(3 of 5) though only n4 holds index 3, and committing 2 carries the older entry with it")


TESTS = [
    test_stale_term_is_refused,
    test_one_vote_per_term,
    test_vote_compares_last_term_then_length,
    test_append_from_new_leader_makes_follower,
    test_append_refused_when_prev_entry_differs,
    test_append_replaces_conflicting_tail,
    test_append_resend_keeps_tail_and_caps_commit,
    test_success_reply_advances_match_and_commit,
    test_failed_reply_moves_next_index_back,
    test_commit_is_highest_current_term_index_on_majority,
]


def main():
    failures = 0
    for test in TESTS:
        with tempfile.TemporaryDirectory() as tmp:
            try:
                test(tmp)
                print(f"ok   {test.__name__}", flush=True)
            except AssertionError as error:
                failures += 1
                print(f"FAIL {test.__name__}\n  {error}\n", flush=True)
            except NotImplementedError as error:
                failures += 1
                print(f"TODO {test.__name__}: {error}", flush=True)
            except Exception:
                failures += 1
                print(f"ERROR {test.__name__}\n{traceback.format_exc()}", flush=True)
    print(f"{len(TESTS) - failures}/{len(TESTS)} unit tests passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
