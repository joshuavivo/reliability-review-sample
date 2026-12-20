-- Quillmere Goods (fictional). Order and wallet service schema.
create table customers (
  id serial primary key,
  email text unique not null,
  balance_cents bigint not null default 0
);
create table products (
  sku text primary key,
  name text not null,
  price double precision not null
);
create table orders (
  id serial primary key,
  customer_id int not null references customers(id),
  sku text not null references products(sku),
  qty int not null,
  total double precision not null,
  charge_id text,
  status text not null default 'paid',
  created_at timestamptz not null default now()
);
create table ledger (
  id serial primary key,
  customer_id int not null references customers(id),
  kind text not null,
  amount_cents bigint not null,
  ref text,
  created_at timestamptz not null default now()
);
create table jobs (
  id serial primary key,
  kind text not null,
  payload jsonb not null,
  status text not null default 'queued',
  created_at timestamptz not null default now()
);
