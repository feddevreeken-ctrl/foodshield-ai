"""The chance of a poor harvest from two readings with a long record: monthly rain and weekly vegetation health.

One module for the test (build_harvest_chance.py) and the live run (build_crop_signals.py), so both read a season the same way.
A reading is an anomaly: rain as an SPI, vegetation as standard deviations from the usual week. A season is a list of monthly
values from planting (or 12 months back for a crop that stands all year) to now, newest last.
"""
import math

import numpy as np

LEADS = range(0, 6)          # months before the harvest starts; a longer lead is read as the longest tested one
CLIP = 3.5
N_LIKE, SPAN = 40, 5         # look-alikes: the 40 nearest past seasons on the last five months
LEVELS = (("alert", 0.50), ("warning", 0.36), ("watch", 0.28))   # chance of a poor harvest; what followed each is in the record


def _mean(v):
    v = [x for x in v if x is not None and x == x]
    return sum(v) / len(v) if v else 0.0


def season_features(rain, veg, crit):
    """[newest, last 3 months, season, sensitive stage] of rain, then of vegetation. No reading counts as usual (0)."""
    out = []
    for s in (rain, veg):
        out += [_mean(s[-1:]), _mean(s[-3:]), _mean(s), _mean([x for x, c in zip(s, crit) if c])]
    return np.clip(np.array(out, float), -CLIP, CLIP)


def design(f, usual):
    """One row of the model: the readings, their squares below and above usual, and the usual chance."""
    f = np.atleast_2d(f)
    u = np.log(np.asarray(usual, float) / (1 - np.asarray(usual, float))).reshape(-1, 1)
    return np.hstack([f, np.minimum(f, 0) ** 2, np.maximum(f, 0) ** 2, u])


def fit(X, y, ridge):
    """Ridge logistic regression on standardised columns; returns a dict that prob() reads."""
    mu, sd = X.mean(0), X.std(0) + 1e-9
    Z = np.hstack([np.ones((len(X), 1)), (X - mu) / sd])
    b, R = np.zeros(Z.shape[1]), np.eye(Z.shape[1]) * ridge
    R[0, 0] = 0
    for _ in range(40):
        p = 1 / (1 + np.exp(-Z @ b))
        step = np.linalg.solve(Z.T @ (Z * (p * (1 - p))[:, None]) + R, Z.T @ (y - p) - R @ b)
        b += step
        if abs(step).max() < 1e-7:
            break
    return {"b": b, "mu": mu, "sd": sd}


def prob(m, X):
    return 1 / (1 + np.exp(-(m["b"][0] + ((X - np.asarray(m["mu"])) / np.asarray(m["sd"])) @ np.asarray(m["b"][1:]))))


def blend(p, like):
    """Model twice, look-alikes once, on the log-odds scale (weights set before the test, not tuned)."""
    lo = lambda q: np.log(q / (1 - q))
    return 1 / (1 + np.exp(-(2 * lo(p) + lo(like)) / 3))


def trace(rain, veg):
    """The last SPAN months of both readings, oldest first; missing = usual."""
    v = [0.0 if x is None or x != x else max(-CLIP, min(CLIP, x)) for s in (rain, veg) for x in ([None] * SPAN + list(s))[-SPAN:]]
    return np.array(v, float)


def nearest(q, lib, k=N_LIKE):
    """Indexes of the k library rows closest to q, nearest first."""
    d = ((lib - q) ** 2).sum(1)
    i = np.argpartition(d, min(k, len(d) - 1))[:k]
    return i[np.argsort(d[i])]


def like_chance(poor, usual):
    """Share of poor harvests among the look-alikes, pulled a little to the crop's usual share."""
    return (sum(poor) + 6 * usual) / (len(poor) + 6)


def level(p):
    return next((n for n, t in LEVELS if p >= t), "none")
