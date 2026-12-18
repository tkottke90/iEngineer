import { Readable } from 'node:stream';
import { expect } from 'chai';
import type { Request, Response } from 'express';
import { TestTypes } from '../../test/helpers/test-types.js';
import { LIMITS } from '../entities/overlays/files.js';
import { createUploadMiddleware } from './overlay-upload.js';

// Contract: multer@2.5.0 (busboy 1.6) memory storage: `req.files` as `{ fieldname, originalname, buffer, size, … }[]`,
// text fields on `req.body`, limit errors as MulterError with `code` LIMIT_FILE_SIZE / LIMIT_FILE_COUNT /
// LIMIT_UNEXPECTED_FILE. Bodies are built by hand and streamed in; no network.

const BOUNDARY = 'iengineer-test-boundary';

type Part =
  | { name: string; value: string }
  | { name: string; filename: string; type: string; content: Buffer };

function multipart(parts: Part[]): Buffer {
  const chunks: Buffer[] = [];
  for (const p of parts) {
    const head =
      'filename' in p
        ? `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${p.name}"; filename="${p.filename}"\r\nContent-Type: ${p.type}\r\n\r\n`
        : `--${BOUNDARY}\r\nContent-Disposition: form-data; name="${p.name}"\r\n\r\n`;
    chunks.push(
      Buffer.from(head, 'utf8'),
      'filename' in p ? p.content : Buffer.from(p.value, 'utf8'),
      Buffer.from('\r\n'),
    );
  }
  chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`));
  return Buffer.concat(chunks);
}

interface Parsed {
  err: unknown;
  files: Array<{ originalname: string; buffer: Buffer }>;
  body: Record<string, unknown>;
}

/** Runs the middleware over a streamed request carrying `body`. */
function parse(body: Buffer): Promise<Parsed> {
  const req = Object.assign(Readable.from([body]), {
    method: 'POST',
    headers: {
      'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
      'content-length': String(body.length),
    },
  }) as unknown as Request & { files?: Parsed['files'] };
  return new Promise((resolve) => {
    createUploadMiddleware()(req, {} as Response, (err?: unknown) =>
      resolve({ err, files: req.files ?? [], body: { ...(req.body as Record<string, unknown>) } }),
    );
  });
}

const svg = (filename: string): Part => ({
  name: 'file',
  filename,
  type: 'image/svg+xml',
  content: Buffer.from('<svg/>'),
});

describe('createUploadMiddleware', () => {
  it(`should parse every file in the file field ${TestTypes.EXTERNAL}`, async () => {
    const { files } = await parse(multipart([svg('a.svg'), svg('b.svg')]));

    expect(files.map((f) => f.originalname)).to.deep.equal(['a.svg', 'b.svg']);
  });

  it(`should keep a file's bytes ${TestTypes.EXTERNAL}`, async () => {
    const { files } = await parse(multipart([svg('a.svg')]));

    expect(files[0].buffer.toString()).to.equal('<svg/>');
  });

  it(`should put the dir field on the body ${TestTypes.EXTERNAL}`, async () => {
    const { body } = await parse(multipart([{ name: 'dir', value: 'img' }, svg('a.svg')]));

    expect(body.dir).to.equal('img');
  });

  it(`should decode a non-ASCII file name as UTF-8 ${TestTypes.EXTERNAL}`, async () => {
    const { files } = await parse(multipart([svg('é-logo.svg')]));

    expect(files[0].originalname).to.equal('é-logo.svg');
  });

  it(`should pass no error for a valid body ${TestTypes.EXTERNAL}`, async () => {
    const { err } = await parse(multipart([svg('a.svg')]));

    expect(err).to.equal(undefined);
  });

  it(`should fail with 413 limit when a file is over 5 MB ${TestTypes.EXTERNAL}`, async () => {
    const big: Part = {
      name: 'file',
      filename: 'big.png',
      type: 'image/png',
      content: Buffer.alloc(LIMITS.binaryBytes + 1),
    };

    const { err } = await parse(multipart([big]));

    expect(err).to.include({ name: 'OverlayError', code: 'limit', statusCode: 413 });
  });

  it(`should fail with 400 invalid when a file comes in another field ${TestTypes.EXTERNAL}`, async () => {
    const { err } = await parse(multipart([{ ...svg('a.svg'), name: 'upload' }]));

    expect(err).to.include({ name: 'OverlayError', code: 'invalid', statusCode: 400 });
  });
});
