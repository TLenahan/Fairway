import { hostname } from 'node:os';

import { localHostnames, socketAllowed } from './server';

const local = new Set(['localhost', '127.0.0.1', '[::1]', '192.168.1.86']);

describe('socketAllowed', () => {
  it("lets the hub's own page open the command socket, here or from the network", () => {
    expect(socketAllowed('http://localhost:4271', 'localhost:4271', '127.0.0.1', local)).toBe(true);
    expect(socketAllowed('http://192.168.1.86:4271', '192.168.1.86:4271', '192.168.1.40', local)).toBe(
      true,
    );
    expect(socketAllowed('http://[::1]:4271', '[::1]:4271', '::1', local)).toBe(true);
  });

  it('refuses a page from anywhere else', () => {
    expect(socketAllowed('http://evil.example', 'localhost:4271', '127.0.0.1', local)).toBe(false);
    expect(socketAllowed('not a url', 'localhost:4271', '127.0.0.1', local)).toBe(false);
  });

  it('refuses a page that re-pointed its own name at the hub', () => {
    expect(socketAllowed('http://evil.example:4271', 'evil.example:4271', '192.168.1.40', local)).toBe(
      false,
    );
  });

  it('lets a non-browser client in only from this machine', () => {
    expect(socketAllowed(undefined, 'localhost:4271', '127.0.0.1', local)).toBe(true);
    expect(socketAllowed(undefined, 'localhost:4271', '::ffff:127.0.0.1', local)).toBe(true);
    expect(socketAllowed(undefined, '192.168.1.86:4271', '192.168.1.40', local)).toBe(false);
  });
});

describe('localHostnames', () => {
  it("includes loopback and this machine's name with .local", () => {
    const names = localHostnames();
    const base = hostname().toLowerCase().replace(/\.(local|localdomain)$/, '');
    expect(names.has('localhost')).toBe(true);
    expect(names.has('127.0.0.1')).toBe(true);
    expect(names.has(`${base}.local`)).toBe(true);
  });
});
