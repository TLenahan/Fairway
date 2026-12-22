# Simulations behind the training design

These scripts produced every simulated figure in `TRAINING_DESIGN_DETAIL.md` (appendix A).
Each `name.py` writes `name.out`, and the design quotes only those outputs.

- `model.py` is the learning model of appendix A.1: the grid of halfway times, gains and wobbles, their starting weights,
  how morning readings are simulated, and the posterior. Use it as the reference when porting the model to TypeScript.
- `sg.py` and `patterns.json` are the rough strokes model and the landing patterns behind the strokes example (section 3).
- `policy.py` holds the focus-picking rules that `g_*.py` and `s_*.py` compare.
- `r_small.py` checks step 3 on half-spread changes and the noise of a spread reading (appendix A.1 and A.2).
- `e_engine.ts` drives the current engine in `libs/insights` and `libs/program` with simulated golfers (appendix A.8).
  It was run on main at commit fd42de5; `e_engine.out` is its output.
- Python 3 with numpy. Run each script from any folder: it finds `model.py` and `policy.py` beside it. Seeds are fixed, so a re-run gives the same output.
