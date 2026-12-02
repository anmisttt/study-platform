#!/usr/bin/env python3
"""Checks the Raft safety and liveness properties against a live local cluster."""
import os
import subprocess
import sys
import time

import raftctl

ROOT = os.path.dirname(os.path.abspath(__file__))


def ctl(*args):
    result = subprocess.run(
        [sys.executable, os.path.join(ROOT, "raftctl.py"), *args],
        capture_output=True, text=True,
    )
    if result.returncode != 0:
        raise AssertionError(f"raftctl {' '.join(args)} failed:\n{result.stdout}{result.stderr}")
    return result.stdout


def dump():
    rows = []
    for node_id, report in raftctl.status_all().items():
        if report is None:
            rows.append(f"    {node_id}: down")
            continue
        entries = " ".join(
            f"{i}:term{e.term}:{e.command}" for i, e in enumerate(report.log, 1)
        ) or "empty"
        rows.append(
            f"    {node_id}: {report.role} term={report.term} "
            f"commit={report.commit_index} log=[{entries}]"
        )
    return "\n".join(rows)


def check(ok, invariant, observed):
    if not ok:
        raise AssertionError(
            f"{invariant}\n  observed: {observed}\n  cluster state:\n{dump()}"
        )


def wait(predicate, timeout=8.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return True
        time.sleep(0.1)
    return False


def unimplemented():
    """Names the handler that raised, so a missing implementation is not a timeout."""
    for node_id in raftctl.cluster():
        path = os.path.join(ROOT, "logs", f"{node_id}.log")
        if not os.path.exists(path):
            continue
        with open(path) as handle:
            text = handle.read()
        if "NotImplementedError" in text:
            marker = text.rsplit("NotImplementedError:", 1)[-1].splitlines()[0]
            return f"{node_id} raised NotImplementedError:{marker} (see logs/{node_id}.log)"
    return None


def fresh(nodes=3):
    ctl("up", "--nodes", str(nodes), "--fresh")
    leader = raftctl.wait_leader()
    check(leader is not None, "Liveness: a healthy cluster must elect one leader",
          unimplemented() or "no single leader within 6s of startup")
    return leader


def converged():
    """Every live node holds the identical history, including uncommitted tails."""
    reports = [r for r in raftctl.status_all().values() if r is not None]
    if len(reports) < len(raftctl.cluster()):
        return False
    histories = {tuple((e.term, e.command) for e in r.log) for r in reports}
    return len(histories) == 1


def all_commands():
    return [
        entry.command
        for report in raftctl.status_all().values() if report is not None
        for entry in report.log
    ]


def logs_agree():
    """Log Matching: equal (index, term) implies equal prefixes."""
    reports = [r for r in raftctl.status_all().values() if r is not None]
    for left in reports:
        for right in reports:
            shared = min(len(left.log), len(right.log))
            for index in range(shared, 0, -1):
                if left.log[index - 1].term != right.log[index - 1].term:
                    continue
                prefix_left = [(e.term, e.command) for e in left.log[:index]]
                prefix_right = [(e.term, e.command) for e in right.log[:index]]
                if prefix_left != prefix_right:
                    return f"{left.id} and {right.id} diverge below index {index}"
                break
    return None


def test_election_safety():
    fresh()
    seen = {}
    deadline = time.monotonic() + 3.0
    while time.monotonic() < deadline:
        for report in raftctl.leaders():
            other = seen.setdefault(report.term, report.id)
            check(other == report.id,
                  "Election Safety: at most one leader per term",
                  f"term {report.term} claimed by {other} and {report.id}")
        time.sleep(0.1)
    check(bool(seen), "Election Safety: a leader must exist to check", "no leader observed")


def test_replication_and_log_matching():
    fresh()
    for key, value in (("a", "1"), ("b", "2"), ("c", "3")):
        index = raftctl.submit(f"set {key} {value}")
        check(index is not None, "Liveness: a healthy leader must commit a command",
              f"set {key} {value} never committed")
    check(wait(lambda: all(
        report is not None and report.commit_index >= 3
        for report in raftctl.status_all().values()
    )), "Replication: every follower must reach the leader's commit index",
         "some node stayed behind commit index 3")
    check(wait(lambda: converged()), "Log Matching Property violated",
          logs_agree() or "nodes still hold different logs")


def test_committed_entry_survives_leader_crash():
    leader = fresh()
    index = raftctl.submit("set owner alice")
    check(index is not None, "Liveness: leader must commit before the crash",
          "set owner alice never committed")
    ctl("kill", leader.id)
    successor = raftctl.wait_leader()
    check(successor is not None, "Liveness: the survivors must elect a new leader",
          f"no leader after killing {leader.id}")
    check(successor.id != leader.id, "Liveness: the dead leader cannot lead again",
          f"{successor.id} still reports itself leader")
    commands = [entry.command for entry in successor.log]
    check("set owner alice" in commands,
          "Leader Completeness: a new leader must hold every committed entry",
          f"{successor.id} log is {commands}")
    check(raftctl.submit("set owner bob") is not None,
          "Liveness: the new leader must accept writes",
          "set owner bob never committed after failover")


def test_no_progress_without_quorum():
    leader = fresh()
    index = raftctl.submit("set k before")
    check(index is not None, "Liveness: leader must commit before losing quorum",
          "set k before never committed")
    survivor = next(n for n in raftctl.cluster() if n != leader.id)
    for node_id in raftctl.cluster():
        if node_id not in (leader.id, survivor):
            ctl("kill", node_id)
    ctl("kill", leader.id)
    time.sleep(1.5)
    check(not raftctl.leaders(),
          "Safety: one node out of three must not elect itself leader",
          f"{[r.id for r in raftctl.leaders()]} claims leadership without a quorum")
    reply = raftctl.submit_to(survivor, "set k during")
    check(reply is None or not reply.ok,
          "Safety: a node without a quorum must refuse writes",
          f"{survivor} accepted the command")
    ctl("start", leader.id)
    restored = raftctl.wait_leader()
    check(restored is not None, "Liveness: progress must resume once a quorum returns",
          "no leader after restoring the second node")
    check(raftctl.submit("set k after") is not None,
          "Liveness: the restored quorum must commit", "set k after never committed")
    check(logs_agree() is None, "Log Matching Property violated", logs_agree())


def test_lagging_follower_is_repaired():
    leader = fresh()
    check(raftctl.submit("set step 1") is not None,
          "Liveness: leader must commit the first entry", "set step 1 never committed")
    lagging, survivor = [n for n in raftctl.cluster() if n != leader.id]
    ctl("kill", lagging)
    for value in ("2", "3"):
        check(raftctl.submit(f"set step {value}") is not None,
              "Liveness: two of three nodes are still a quorum",
              f"set step {value} never committed with {lagging} down")

    ctl("kill", leader.id)
    ctl("kill", survivor)
    # The timeouts make the stale node campaign well before the up-to-date one,
    # so its candidacy has to be refused on the log comparison, not on timing.
    ctl("--election-timeout-ms", "1500", "start", survivor)
    ctl("--election-timeout-ms", "150", "start", lagging)
    successor = raftctl.wait_leader(timeout=12.0)
    check(successor is not None, "Liveness: the two live nodes must elect a leader",
          f"no leader after restarting {lagging} and {survivor}")
    check(successor.id == survivor,
          "Election restriction: a candidate missing committed entries must not win",
          f"{lagging} became leader although {survivor} held the longer log")

    ctl("start", leader.id)
    check(wait(lambda: converged()),
          "Log Matching: a lagging follower must be repaired to the leader's history",
          logs_agree() or f"{lagging} never caught up")
    check(raftctl.submit("set step 4") is not None,
          "Liveness: the new leader must commit in its own term",
          "set step 4 never committed after the repair")
    applied = wait(lambda: (raftctl.status(lagging) or successor).state.get("step") == "4")
    report = raftctl.status(lagging)
    check(applied,
          "State Machine Safety: the repaired follower must apply every committed command",
          f"{lagging} state is {dict(report.state) if report else 'down'}")


def test_minority_partition_cannot_commit():
    leader = fresh()
    check(raftctl.submit("set x 1") is not None,
          "Liveness: leader must commit before the partition", "set x 1 never committed")
    majority = [n for n in raftctl.cluster() if n != leader.id]
    ctl("partition", leader.id, ",".join(majority))

    successor = raftctl.wait_leader_in(majority)
    check(successor is not None, "Liveness: the majority side must elect a leader",
          f"no leader among {majority} after isolating {leader.id}")
    check(successor.term > leader.term,
          "Election Safety: the new leader must use a higher term",
          f"{successor.id} term {successor.term} vs isolated {leader.term}")

    stale = raftctl.submit_to(leader.id, "set x stale")
    if stale is not None and stale.ok:
        check(not wait(lambda: raftctl.committed_on(leader.id, stale.index), timeout=2.0),
              "Safety: an isolated leader must not commit",
              f"{leader.id} committed index {stale.index} without a quorum")
    for value in ("1", "2"):
        check(raftctl.submit_through(successor.id, f"set y {value}") is not None,
              "Liveness: the majority side must keep committing",
              f"set y {value} never committed while {leader.id} was isolated")

    ctl("heal")
    check(wait(lambda: (raftctl.status(leader.id) or successor).role != "leader"),
          "Safety: the isolated leader must step down once it sees the newer term",
          f"{leader.id} still reports itself leader after the partition healed")
    check(raftctl.submit("set y 3") is not None,
          "Liveness: the healed cluster must commit again", "set y 3 never committed")
    check(wait(lambda: converged()),
          "Log Matching: the healed cluster must converge on one history",
          logs_agree() or "nodes still hold different logs")
    check("set x stale" not in all_commands(),
          "Log Matching: the isolated leader's uncommitted entry must be overwritten",
          f"set x stale survived in {all_commands()}")


def test_restart_recovers_persisted_state():
    fresh()
    check(raftctl.submit("set durable yes") is not None,
          "Liveness: leader must commit before the restart", "set durable yes never committed")
    ctl("down")
    ctl("up")
    leader = raftctl.wait_leader()
    check(leader is not None, "Liveness: a restarted cluster must elect a leader",
          "no leader after restarting every node")
    commands = [entry.command for entry in leader.log]
    check("set durable yes" in commands,
          "Leader Completeness: the entry committed before the restart must be in the new leader's log",
          f"{leader.id} log is {commands}")
    # commitIndex is volatile, and an entry from an earlier term may not be
    # committed by replica count alone, so progress in the new term must come first.
    check(raftctl.submit("set fresh yes") is not None,
          "Liveness: the restarted cluster must commit in its new term",
          "set fresh yes never committed")
    check(wait(lambda: all(
        report is not None and report.state.get("durable") == "yes"
        for report in raftctl.status_all().values()
    )), "State Machine Safety: every node must reapply the entry committed before the restart",
         "some node never applied set durable yes")


TESTS = [
    test_election_safety,
    test_replication_and_log_matching,
    test_committed_entry_survives_leader_crash,
    test_no_progress_without_quorum,
    test_lagging_follower_is_repaired,
    test_minority_partition_cannot_commit,
    test_restart_recovers_persisted_state,
]


def main():
    failures = 0
    try:
        for test in TESTS:
            print(f"--- {test.__name__}", flush=True)
            try:
                test()
                print(f"ok  {test.__name__}", flush=True)
            except AssertionError as error:
                failures += 1
                print(f"FAIL {test.__name__}\n{error}\n", flush=True)
    finally:
        ctl("down")
    print(f"{len(TESTS) - failures}/{len(TESTS)} checks passed")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
