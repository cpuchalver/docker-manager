import { PassThrough, type Readable } from 'node:stream';
import type Docker from 'dockerode';

export interface LogLine {
  stream: 'stdout' | 'stderr';
  ts: string | null;
  text: string;
}

const MAX_LINE = 16 * 1024;

/** Splits "2024-01-01T00:00:00.000000000Z message" produced by timestamps=true. */
export function parseLine(raw: string, stream: LogLine['stream']): LogLine {
  const m = /^(\d{4}-\d{2}-\d{2}T\S+Z) (.*)$/s.exec(raw);
  const text = (m ? m[2] : raw).replace(/\r$/, '');
  return { stream, ts: m ? m[1] : null, text: text.length > MAX_LINE ? text.slice(0, MAX_LINE) + '…' : text };
}

/**
 * Docker multiplexes stdout/stderr in an 8-byte-framed stream unless the
 * container has a TTY. Returns a callback-based line reader for either case.
 */
export function readLines(docker: Docker, stream: Readable, tty: boolean, onLine: (l: LogLine) => void): () => void {
  const outputs: [PassThrough, LogLine['stream']][] = [
    [new PassThrough(), 'stdout'],
    [new PassThrough(), 'stderr'],
  ];
  if (tty) stream.pipe(outputs[0][0]);
  else docker.modem.demuxStream(stream, outputs[0][0], outputs[1][0]);
  stream.on('end', () => outputs.forEach(([o]) => o.end()));

  for (const [out, name] of outputs) {
    let buf = '';
    out.setEncoding('utf8');
    out.on('data', (chunk: string) => {
      buf += chunk;
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        onLine(parseLine(buf.slice(0, idx), name));
        buf = buf.slice(idx + 1);
      }
      if (buf.length > MAX_LINE * 4) {
        onLine(parseLine(buf, name));
        buf = '';
      }
    });
    out.on('end', () => buf && onLine(parseLine(buf, name)));
  }
  return () => {
    stream.destroy();
    outputs.forEach(([o]) => o.destroy());
  };
}

/** Non-follow log fetch: Docker returns a Buffer, which we demux by hand. */
export function demuxBuffer(buf: Buffer, tty: boolean): LogLine[] {
  const lines: LogLine[] = [];
  const push = (text: string, stream: LogLine['stream']) => {
    const parts = text.split('\n');
    if (parts[parts.length - 1] === '') parts.pop();
    for (const p of parts) lines.push(parseLine(p, stream));
  };
  if (tty) {
    push(buf.toString('utf8'), 'stdout');
    return lines;
  }
  let off = 0;
  // Frames can interleave streams; keep their order by emitting per frame.
  while (off + 8 <= buf.length) {
    const type = buf[off];
    const len = buf.readUInt32BE(off + 4);
    const payload = buf.subarray(off + 8, off + 8 + len).toString('utf8');
    off += 8 + len;
    const name = type === 2 ? 'stderr' : 'stdout';
    push(payload, name);
  }
  return lines;
}
