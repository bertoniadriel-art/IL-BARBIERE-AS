// @vitest-environment node
/**
 * Static checks over 2026-12-11_vip_chain_origin.sql. They pin the shape the
 * generator relies on; they do not prove the database accepts it.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const sql = readFileSync(
  resolve(__dirname, '../migrations/2026-12-11_vip_chain_origin.sql'),
  'utf-8'
);
const flat = sql
  .split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
  .replace(/\s+/g, ' ');

describe('2026-12-11_vip_chain_origin.sql', () => {
  it('is wrapped in a transaction', () => {
    expect(flat).toMatch(/^ ?begin;/i);
    expect(flat).toMatch(/commit; ?$/i);
  });

  it('adds both stamp columns idempotently, with a non-blocking FK', () => {
    expect(flat).toMatch(
      /add column if not exists vip_client_id uuid references public\.vip_clients \(id\) on delete set null/i
    );
    expect(flat).toMatch(/add column if not exists vip_slot_date date/i);
  });

  it('indexes the chain lookup', () => {
    expect(flat).toMatch(
      /create index if not exists appointments_vip_chain_idx on public\.appointments \(vip_client_id, vip_slot_date\)/i
    );
  });

  it('backfills only generator rows on a slot owned by exactly one active VIP', () => {
    expect(flat).toMatch(/a\.qr_hash like 'VIP-%'/i);
    expect(flat).toMatch(/a\.vip_client_id is null/i);
    expect(flat).toMatch(/v\.active/i);
    expect(flat).toMatch(/extract\(dow from a\.appointment_date\)/i);
    expect(flat).toMatch(/\) = 1;/);
  });

  it('touches no other table and drops nothing outside the rollback comments', () => {
    expect(flat).not.toMatch(/drop /i);
    expect(flat).not.toMatch(/delete from/i);
    expect((flat.match(/update public\.\w+/gi) ?? []).every((u) => /appointments/i.test(u))).toBe(
      true
    );
  });
});
