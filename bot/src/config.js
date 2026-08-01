// Central place for environment configuration; fail fast on anything missing.
function required(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is required`);
    process.exit(1);
  }
  return value;
}

export const config = {
  botToken: required('TELEGRAM_BOT_TOKEN'),
  groupChatId: Number(required('TELEGRAM_CHAT_ID')),
};
