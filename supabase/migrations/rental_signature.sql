-- Digital e-signature on the rental agreement (2.5).
alter table rentals
  add column if not exists signature text,          -- PNG data URL of the renter's signature
  add column if not exists signed_at timestamptz,
  add column if not exists signer_name text;
