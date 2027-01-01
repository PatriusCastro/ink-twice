-- Everything hangs from users, so deleting one deletes all of it. Running this again changes nothing.
-- Tokens, tickets and codes are kept only as hashes.
create table if not exists users (id uuid primary key default gen_random_uuid(), email text not null unique, created timestamptz not null default now());

create table if not exists logins (ticket text primary key, code text not null, email text not null, ip text not null, tries int not null default 0, made timestamptz not null default now(), used boolean not null default false);
create index if not exists logins_made on logins (made);

create table if not exists sessions (token text primary key, id uuid not null unique default gen_random_uuid(), owner uuid not null references users on delete cascade, name text not null, created timestamptz not null default now(), seen timestamptz not null default now());
create index if not exists sessions_owner on sessions (owner);

create table if not exists passkeys (id text primary key, owner uuid not null references users on delete cascade, key bytea not null, counter bigint not null, name text not null, created timestamptz not null default now());
create table if not exists challenges (id text primary key, challenge text not null, owner uuid references users on delete cascade, made timestamptz not null default now());

-- Ids come from devices, so they only mean something together with their owner.
create table if not exists notebooks (owner uuid not null references users on delete cascade, id text not null, head bigint not null default 0, tidied bigint not null default 0, bytes bigint not null default 0, gone timestamptz, primary key (owner, id));
create table if not exists ops (
  owner uuid not null, notebook text not null, seq bigint not null, device text not null, clock bigint not null,
  body json not null, files text[] not null default '{}', bytes int not null,
  primary key (owner, notebook, seq), unique (owner, notebook, device, clock),
  foreign key (owner, notebook) references notebooks on delete cascade);
create index if not exists ops_files on ops using gin (files);

-- One copy per person, never shared between people: telling someone that a file is already here would tell them who has it.
create table if not exists files (owner uuid not null references users on delete cascade, sha text not null, type text not null, bytes bigint not null, ready boolean not null default false, wanted timestamptz not null default now(), primary key (owner, sha));

create table if not exists shares (id uuid primary key default gen_random_uuid(), token text not null unique, owner uuid not null, notebook text not null, made timestamptz not null default now(), ends timestamptz,
  foreign key (owner, notebook) references notebooks on delete cascade);
