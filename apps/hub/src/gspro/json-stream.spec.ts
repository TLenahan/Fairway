import { JsonObjectStream } from './json-stream';

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('JsonObjectStream', () => {
  it('splits concatenated objects from one read', () => {
    const stream = new JsonObjectStream();
    const { values, malformed } = stream.push(
      bytes('{"Code":201,"Player":{"Club":"DR"}}{"Code":200}'),
    );
    expect(values).toEqual([{ Code: 201, Player: { Club: 'DR' } }, { Code: 200 }]);
    expect(malformed).toEqual([]);
  });

  it('holds a partial object until the rest arrives', () => {
    const stream = new JsonObjectStream();
    expect(stream.push(bytes('{"Code":2')).values).toEqual([]);
    expect(stream.push(bytes('00,"Message":"ok"}')).values).toEqual([
      { Code: 200, Message: 'ok' },
    ]);
  });

  it('ignores braces and escaped quotes inside strings', () => {
    const stream = new JsonObjectStream();
    const { values } = stream.push(bytes('{"Message":"a } \\" { b"}'));
    expect(values).toEqual([{ Message: 'a } " { b' }]);
  });

  it('skips whitespace and junk between objects', () => {
    const stream = new JsonObjectStream();
    const { values } = stream.push(bytes(' \r\n{"Code":200}\n xx {"Code":200}\n'));
    expect(values).toHaveLength(2);
  });

  it('reports a complete but invalid object and keeps going', () => {
    const stream = new JsonObjectStream();
    const { values, malformed } = stream.push(bytes('{Code:200}{"Code":200}'));
    expect(malformed).toEqual(['{Code:200}']);
    expect(values).toEqual([{ Code: 200 }]);
  });

  it('decodes a multi-byte character split across reads', () => {
    const stream = new JsonObjectStream();
    const all = bytes('{"Message":"café"}');
    stream.push(all.slice(0, all.length - 3));
    expect(stream.push(all.slice(all.length - 3)).values).toEqual([{ Message: 'café' }]);
  });

  it('drops a runaway unterminated object instead of growing forever', () => {
    const stream = new JsonObjectStream();
    const { malformed } = stream.push(bytes(`{"x":"${'a'.repeat(70_000)}`));
    expect(malformed).toHaveLength(1);
    expect(stream.push(bytes('{"Code":200}')).values).toEqual([{ Code: 200 }]);
  });
});
