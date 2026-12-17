#!/usr/bin/env -S node
import type { Contract as Start } from '../../snapshots/6728f56fba35b5976befd6853daa939e3758a18b118c467cc761940469311653/contract';
import startContract from '../../snapshots/6728f56fba35b5976befd6853daa939e3758a18b118c467cc761940469311653/contract.json' with { type: 'json' };
import type { Contract as End } from '../../snapshots/c84c7e95087568e3e397939bacf9ef837562f4206d8295b65629d840c48e4ca9/contract';
import endContract from '../../snapshots/c84c7e95087568e3e397939bacf9ef837562f4206d8295b65629d840c48e4ca9/contract.json' with { type: 'json' };
import { Migration, MigrationCLI, col } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.addColumn({
        schema: 'public',
        table: 'clients',
        column: col('redis_password_hash', 'text', { codecRef: { codecId: 'pg/text@1' } }),
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
