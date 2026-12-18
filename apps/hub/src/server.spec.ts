import { sameOrigin } from './server';

describe('sameOrigin', () => {
  it("lets the hub's own page open the command socket", () => {
    expect(sameOrigin('http://192.168.1.86:4271', '192.168.1.86:4271')).toBe(true);
    expect(sameOrigin('http://localhost:4271', 'localhost:4271')).toBe(true);
  });

  it('lets a client with no origin connect: it is not a browser page', () => {
    expect(sameOrigin(undefined, 'localhost:4271')).toBe(true);
  });

  it('refuses a page from anywhere else', () => {
    expect(sameOrigin('http://evil.example', 'localhost:4271')).toBe(false);
    expect(sameOrigin('http://192.168.1.50:4271', '192.168.1.86:4271')).toBe(false);
    expect(sameOrigin('not a url', 'localhost:4271')).toBe(false);
  });
});
