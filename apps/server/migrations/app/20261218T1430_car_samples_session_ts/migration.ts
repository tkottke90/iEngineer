#!/usr/bin/env -S node
import type { Contract as End } from '../../snapshots/e4ceda377b6965a03204660c12cadef4b4db7183b9e4fe0f25cd45561294758d/contract';
import endContract from '../../snapshots/e4ceda377b6965a03204660c12cadef4b4db7183b9e4fe0f25cd45561294758d/contract.json' with { type: 'json' };
import type { Contract as Start } from '../../snapshots/e4dc7eeb596637a32f8cda646818c0f513d5edf750352c69b0ebe86f8118656f/contract';
import startContract from '../../snapshots/e4dc7eeb596637a32f8cda646818c0f513d5edf750352c69b0ebe86f8118656f/contract.json' with { type: 'json' };
import { Migration, MigrationCLI } from '@prisma/orm-postgres/migration';

export default class M extends Migration<Start, End> {
  override readonly startContractJson = startContract;
  override readonly endContractJson = endContract;

  override get operations() {
    return [
      this.createIndex({
        schema: 'public',
        table: 'car_samples',
        index: 'car_samples_session_ts_idx',
        columns: ['session_key', 'ts'],
      }),
    ];
  }
}

MigrationCLI.run(import.meta.url, M);
