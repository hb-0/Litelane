-- Add optional phone and IM user ID on users for native @mentions in Feishu, WeCom, and DingTalk webhooks.

ALTER TABLE users ADD COLUMN phone TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN im_user_id TEXT NOT NULL DEFAULT '';
