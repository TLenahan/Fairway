import {
  SwingSync,
  alignedTime,
  allowedDrift,
  burstFrame,
  stepBurst,
} from './clip-sync';

/** A video element that only keeps the state the sync reads and writes. */
class FakeVideo {
  currentTime = 0;
  duration = 4;
  paused = true;
  playbackRate = 1;
  private readonly listeners = new Map<string, Array<(event: Event) => void>>();

  play(): Promise<void> {
    this.paused = false;
    this.emit('play');
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
    this.emit('pause');
  }
  addEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  removeEventListener(type: string, listener: (event: Event) => void): void {
    this.listeners.set(
      type,
      (this.listeners.get(type) ?? []).filter((l) => l !== listener),
    );
  }
  /** The user scrubs the video's own control to `time`. */
  scrub(time: number): void {
    this.currentTime = time;
    this.emit('seeking');
  }
  emit(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener(new Event(type));
    }
  }
}

function harness() {
  const clock = { t: 0 };
  let pending: (() => void) | null = null;
  const sync = new SwingSync(
    () => clock.t,
    (tick) => {
      pending = tick;
      return 1;
    },
    () => {
      pending = null;
    },
  );
  /** One animation frame, after the clock has moved past any own-change window. */
  const frame = (): void => {
    clock.t += 1000;
    const tick = pending;
    pending = null;
    tick?.();
  };
  return { sync, frame, isRunning: () => pending !== null };
}

describe('alignedTime', () => {
  it('puts the follower the same distance from its own impact', () => {
    expect(alignedTime(2.5, 3, 2.8, 4)).toBeCloseTo(2.3);
  });

  it('keeps the follower inside its clip', () => {
    expect(alignedTime(0.1, 3, 2, 4)).toBe(0);
    expect(alignedTime(3.9, 2, 3, 4)).toBe(4);
  });
});

describe('SwingSync', () => {
  it('keeps the face-on video on the down-the-line moment while it plays and when paused', () => {
    const { sync, frame } = harness();
    const dtl = new FakeVideo();
    const faceOn = new FakeVideo();
    sync.add(dtl, 3.0, 120);
    sync.add(faceOn, 2.9, 120);

    void dtl.play();
    dtl.currentTime = 1.5;
    frame();
    expect(faceOn.paused).toBe(false);
    expect(faceOn.currentTime).toBeCloseTo(1.4);

    dtl.pause();
    dtl.currentTime = 3.0;
    frame();
    expect(faceOn.paused).toBe(true);
    expect(Math.abs(faceOn.currentTime - 2.9)).toBeLessThanOrEqual(allowedDrift(true));
  });

  it('moves the leader when the user scrubs the other video', () => {
    const { sync, frame } = harness();
    const dtl = new FakeVideo();
    const faceOn = new FakeVideo();
    sync.add(dtl, 3.0, 120);
    sync.add(faceOn, 2.5, 120);
    frame();
    faceOn.scrub(2.0);
    expect(dtl.currentTime).toBeCloseTo(2.5);
  });

  it('pauses every video on its own impact, and slows them together', () => {
    const { sync, frame } = harness();
    const dtl = new FakeVideo();
    const faceOn = new FakeVideo();
    sync.add(dtl, 3.0, 120);
    sync.add(faceOn, 2.75, 120);
    void dtl.play();
    frame();

    sync.toImpact();
    expect([dtl.paused, faceOn.paused]).toEqual([true, true]);
    expect([dtl.currentTime, faceOn.currentTime]).toEqual([3.0, 2.75]);

    sync.setSpeed(0.25);
    expect([dtl.playbackRate, faceOn.playbackRate]).toEqual([0.25, 0.25]);
  });

  it('steps both videos a frame at a time, paused', () => {
    const { sync, frame } = harness();
    const dtl = new FakeVideo();
    const faceOn = new FakeVideo();
    sync.add(dtl, 3.0, 120);
    sync.add(faceOn, 2.5, 120);
    dtl.currentTime = 3.0;
    sync.step(1);
    frame();
    expect(dtl.currentTime).toBeCloseTo(3 + 1 / 120);
    expect(faceOn.currentTime).toBeCloseTo(2.5 + 1 / 120);
    expect(faceOn.paused).toBe(true);
  });

  it('stops its frame loop once the last video is taken out', () => {
    const { sync, isRunning } = harness();
    const remove = sync.add(new FakeVideo(), 3, 120);
    expect(isRunning()).toBe(true);
    remove();
    expect(isRunning()).toBe(false);
  });
});

describe('the EYE MINI burst on the shared timeline', () => {
  const frameS = 1 / 240;

  it('shows the club coming before impact, the ball gone after, the stepped frame on it', () => {
    expect(burstFrame(-0.1, frameS, 8, 23)).toBe(0);
    expect(burstFrame(0.1, frameS, 8, 23)).toBe(23);
    expect(burstFrame(0.001, frameS, 8, 23)).toBe(8);
  });

  it('walks the burst on the impact frame before moving the videos', () => {
    expect(stepBurst(true, 8, 23, 1)).toEqual({ held: 9, moveVideos: false });
    expect(stepBurst(true, 23, 23, 1)).toEqual({ held: 23, moveVideos: true });
    expect(stepBurst(true, 0, 23, -1)).toEqual({ held: 0, moveVideos: true });
    expect(stepBurst(false, 8, 23, 1)).toEqual({ held: 8, moveVideos: true });
  });
});
