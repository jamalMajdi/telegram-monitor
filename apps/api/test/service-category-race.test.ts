import { before, after, it } from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, type TestServer } from './harness.js';
import { FakeGateway } from './telegram-fakes.js';
import { FakeBotApiClient, fakeBotToken } from './publish-fakes.js';
import { PublishScenario, type ScenarioHarness } from './publish-scenario.js';

let server: TestServer;
let scenario: PublishScenario;
let h: ScenarioHarness;
let second: string;
const gateway = new FakeGateway();
const bot = new FakeBotApiClient();

before(async () => {
  server = await startTestServer({ telegramGateway: gateway, botApiClient: bot });
  scenario = new PublishScenario({ server, gateway, botApi: bot, makeToken: fakeBotToken });
  h = await scenario.create();
  bot.addChat('@race_second', { chatId: '-1009876543209', kind: 'channel', title: 'اختبار', username: 'race_second' });
  bot.setMember('-1009876543209', h.botTelegramId, { status: 'administrator', canPostMessages: true, canEditMessages: false });
  const dest = await h.api.post('/api/v1/telegram/publish/destinations', { identifier: '@race_second' });
  assert.equal(dest.status, 201);
  second = (dest.body as any).destination.id;
  const ids = await server.sql(`insert into rule_sets(user_id,kind,name) values
    ($1,'classification','race programmer'),($1,'classification','race student') returning id`, [h.userId]);
  await server.sql(`insert into service_category_config(user_id,programming_classification_id,student_classification_id,programming_destination_id,student_destination_id)
    values($1,$2,$3,$4,$5)`, [h.userId, ids.rows[0]!.id, ids.rows[1]!.id, h.destinationId, second]);
});
after(async () => { if (server) await server.close(); });

it('قيد القاعدة يمنع عمليتي إدراج متزامنتين إلى وجهتين مختلفتين', async () => {
  const identity = await scenario.emit(h, 'رسالة اختبار للقفل');
  const insert = (destination: string) => server.sql(`insert into deliveries(user_id,identity_id,destination_id,status,review,review_reason)
    values ($1,$2,$3,'awaiting_review','pending','message')`, [h.userId, identity, destination]);
  const outcomes = await Promise.allSettled([insert(h.destinationId), insert(second)]);
  assert.equal(outcomes.filter((item) => item.status === 'fulfilled').length, 1);
  assert.equal(outcomes.filter((item) => item.status === 'rejected').length, 1);
  const chosen = await server.sql('select destination_id from deliveries where identity_id=$1', [identity]);
  assert.equal(chosen.rowCount, 1);
  const selected = chosen.rows[0]!.destination_id;
  const other = selected === h.destinationId ? second : h.destinationId;
  await server.sql('delete from deliveries where identity_id=$1', [identity]);
  await assert.rejects(insert(other), /service_category_one_destination_only/);
  const saved = await server.sql('select service_category_destination_id from message_identity where id=$1', [identity]);
  assert.equal(saved.rows[0]?.service_category_destination_id, selected);
});
