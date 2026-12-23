import math
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from eval.phase2 import conformal, dsr, panel_returns, pbo


class PhaseTwo(unittest.TestCase):
    def test_embargo_maturity_cost_and_completeness(self):
        t = datetime(2024, 1, 1, tzinfo=timezone.utc)
        stamp = lambda offset: (t+timedelta(days=offset)).isoformat()
        row = dict(issued=stamp(0), published_at=stamp(0), feature_known_at=stamp(0),
                   trained_through=stamp(-31), settled=stamp(30), recorded_at=stamp(31),
                   asset_return=.25, benchmark_return=.125, weights={"a":1, "b":.5}, costs={"a":.125,"b":0})
        panel = dict(trials=["a","b"], selected="a", source="fixture", complete=True,
                     registered_at=stamp(-90), rows=[row])
        now = t+timedelta(days=31)
        self.assertEqual(panel_returns(panel, now)[0], [[0, 0]])
        for change in [dict(trained_through=stamp(-30)), dict(recorded_at=stamp(32)),
                       dict(issued=stamp(-1)), dict(feature_known_at=stamp(1)),
                       dict(settled=stamp(29)), dict(costs={"a":0})]:
            self.assertEqual(panel_returns(dict(panel, rows=[dict(row, **change)]), now)[0], [])
        with self.assertRaises(ValueError):
            panel_returns(dict(panel, rows=[row, row]), now)

    def test_panel_statistics(self):
        matrix = [[.2 + math.sin(i), -.2 + math.sin(i)] for i in range(48)]
        self.assertEqual(pbo(matrix), 0)
        self.assertGreater(dsr(matrix, 0), dsr(matrix, 1))
        self.assertIsNone(dsr([[1, 2]]*50, 0))
        self.assertIsNone(pbo(matrix[:47]))
        self.assertIsNone(dsr(matrix[:35], 0))

    def test_conformal_never_uses_test_outcome_or_future_for_bounds(self):
        rows = [SimpleNamespace(date=i, close=100+math.sin(i/7)) for i in range(1100)]
        first = conformal(rows)[0]
        self.assertEqual(first["calibration"], 24)
        self.assertEqual(first["target"]-first["origin"], 30)
        rows[first["target"]].close = 500
        changed = conformal(rows)[0]
        self.assertEqual((first["low"],first["high"]), (changed["low"],changed["high"]))
        self.assertFalse(changed["hit"])
        self.assertEqual(conformal(rows[:500]), [])
