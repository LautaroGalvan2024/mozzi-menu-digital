-- Run after 202612250001 COMMIT, in a separate transaction. VALIDATE checks
-- existing data under SHARE UPDATE EXCLUSIVE, allowing concurrent writes.
set local lock_timeout = '500ms';

alter table public.order_items validate constraint order_items_quantity_check;
alter table private.store_customer_habits validate constraint store_customer_habits_items_check;
alter table private.commerce_workflow_flags validate constraint commerce_workflow_flags_store_max_units_check;
