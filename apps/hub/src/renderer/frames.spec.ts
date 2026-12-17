import { frameAt, frameLayout } from './frames';

describe('frameLayout', () => {
  const names = [
    'ball1_0001.jpg',
    'ball0_0002.jpg',
    'ball0_0001.jpg',
    'ballimpact.jpg',
    'image1_0010.jpg',
    'image0_0002.jpg',
    'image0_0010.jpg',
    'image1_0002.jpg',
    'image1_0011.jpg',
  ];

  it('splits the composite, both cameras and the ball crops', () => {
    const layout = frameLayout(names);
    expect(layout.composite).toBe('ballimpact.jpg');
    expect(layout.cameras).toEqual([
      { camera: '0', frames: ['image0_0002.jpg', 'image0_0010.jpg'] },
      {
        camera: '1',
        frames: ['image1_0002.jpg', 'image1_0010.jpg', 'image1_0011.jpg'],
      },
    ]);
    expect(layout.ballCrops).toEqual([
      'ball0_0001.jpg',
      'ball0_0002.jpg',
      'ball1_0001.jpg',
    ]);
    expect(layout.length).toBe(3);
  });

  it('copes with a set that has no sequences', () => {
    const layout = frameLayout(['ballimpact.jpg']);
    expect(layout.cameras).toEqual([]);
    expect(layout.length).toBe(0);
  });

  it('holds a shorter camera on its last frame', () => {
    const [short] = frameLayout(names).cameras;
    expect(frameAt(short, 2)).toBe('image0_0010.jpg');
    expect(frameAt(short, -1)).toBe('image0_0002.jpg');
  });
});
