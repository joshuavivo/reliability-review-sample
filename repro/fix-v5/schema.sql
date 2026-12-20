-- Quillmere Goods (fictional). Order and wallet service schema.
create table customers (
  id serial primary key,
  email text unique not null,
  balance_cents bigint not null default 0
);
create table products (
  sku text primary key,
  name text not null,
  price_cents int not null
);
create table orders (
  id serial primary key,
  customer_id int not null references customers(id),
  sku text not null references products(sku),
  qty int not null check (qty > 0),
  total_cents bigint not null check (total_cents > 0),
  charge_id text,
  idempotency_key text not null,
  status text not null default 'paid',
  created_at timestamptz not null default now(),
  unique (customer_id, idempotency_key)
);
create table ledger (
  id serial primary key,
  customer_id int not null references customers(id),
  kind text not null,
  amount_cents bigint not null,
  ref text,
  check (kind <> 'spend' or amount_cents < 0),
  created_at timestamptz not null default now()
);
create table jobs (
  id serial primary key,
  kind text not null,
  payload jsonb not null,
  status text not null default 'queued',
  created_at timestamptz not null default now()
);
-- one top-up per provider event, one welcome credit per customer (F2, F3)
create unique index ledger_topup_once on ledger (ref) where kind = 'topup';
create unique index ledger_welcome_once on ledger (customer_id) where kind = 'welcome';
