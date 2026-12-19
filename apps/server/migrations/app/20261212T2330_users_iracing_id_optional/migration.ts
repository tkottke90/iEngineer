#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/6d1c8fb9f406c8b83c5485d4bc15d9646969c3f492d6ff14bbc9008914979aa8/contract';
import endContract from '../../snapshots/6d1c8fb9f406c8b83c5485d4bc15d9646969c3f492d6ff14bbc9008914979aa8/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/f755e7e01f4f1ee963db2d05bdc5ac4d052dcf31d56c3b2cb983ce167300c308/contract';
import startContract from '../../snapshots/f755e7e01f4f1ee963db2d05bdc5ac4d052dcf31d56c3b2cb983ce167300c308/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [this.dropNotNull({ schema: 'public', table: 'users', column: 'iracing_id' })];
  }
}

MigrationCLI.run(import.meta.url, M);
