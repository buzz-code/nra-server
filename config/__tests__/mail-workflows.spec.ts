import { getMailWorkflowRequestConfig } from '../mail-workflows';

describe('getMailWorkflowRequestConfig', () => {
  const original = process.env.N8N_WEBHOOK_TOKEN;
  afterEach(() => {
    if (original === undefined) delete process.env.N8N_WEBHOOK_TOKEN;
    else process.env.N8N_WEBHOOK_TOKEN = original;
  });

  it('sends the n8n token header when configured', () => {
    process.env.N8N_WEBHOOK_TOKEN = 'tok';
    expect(getMailWorkflowRequestConfig()).toEqual({ headers: { 'X-N8N-Token': 'tok' } });
  });

  it('sends no header when the token is not set', () => {
    delete process.env.N8N_WEBHOOK_TOKEN;
    expect(getMailWorkflowRequestConfig()).toEqual({ headers: {} });
  });
});
