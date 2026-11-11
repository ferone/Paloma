"""Procurement forecasting pipeline (lite mode: statsmodels + xgboost).

The command line is run.py (version | backtest | forecast | score; PROGRESS / RESULT protocol on
stdout); the npm entry is run.mjs, which resolves the interpreter (PROC_PYTHON -> ml/.venv-proc ->
the metals interpreter). This marker makes the folder a package so that both `pytest ml` (the metals
npm run ml:test) and `pytest ml/procurement` (npm run proc:pytest) collect it. It imports nothing.
"""
