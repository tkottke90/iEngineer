#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/0742fea21342917ebf8ac67b92211980b6af47bc484ab03da4778793597869a2/contract';
import endContract from '../../snapshots/0742fea21342917ebf8ac67b92211980b6af47bc484ab03da4778793597869a2/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/a80e4e1eab4e4ca4c4553017a7a3cc34d7e2bf097de070668cc535d3c7970e3f/contract';
import startContract from '../../snapshots/a80e4e1eab4e4ca4c4553017a7a3cc34d7e2bf097de070668cc535d3c7970e3f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'clients',
        column: col('client_version', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
