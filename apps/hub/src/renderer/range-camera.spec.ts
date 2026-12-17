import { fitCamera, project } from './range-camera';

describe('range camera', () => {
  it('puts the ball near the bottom edge when nothing else constrains it', () => {
    const camera = fitCamera(800, 400, []);
    const ball = project(camera, { x: 0, y: 0, z: 0 });
    // the camera stands left of the line, so the ball sits right of centre
    expect(ball.sx).toBeGreaterThan(400);
    expect(ball.sx).toBeLessThan(800);
    const aim = project(camera, { x: 140, y: 0, z: 0 });
    expect(aim.sx).toBeCloseTo(400, 6);
    expect(ball.sy).toBeCloseTo(390, 6);
  });

  it('pulls back so a high apex and a wide miss stay on screen', () => {
    const apex = { x: 120, y: 35, z: 0 };
    const miss = { x: 180, y: 0, z: -40 };
    const camera = fitCamera(800, 400, [apex, miss]);
    const top = project(camera, apex);
    const left = project(camera, miss);
    expect(top.sy).toBeGreaterThanOrEqual(0);
    expect(left.sx).toBeGreaterThanOrEqual(0);
    // the ball stays on the bottom edge either way
    expect(project(camera, { x: 0, y: 0, z: 0 }).sy).toBeCloseTo(390, 6);
  });

  it('draws farther ground closer to the horizon', () => {
    const camera = fitCamera(800, 400, []);
    const near = project(camera, { x: 50, y: 0, z: 0 });
    const far = project(camera, { x: 200, y: 0, z: 0 });
    expect(far.sy).toBeLessThan(near.sy);
    expect(far.sy).toBeGreaterThan(camera.horizonY);
  });
});
