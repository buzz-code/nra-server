export const mailWorkflowUrls = {
    saveMailAddress: 'https://n8n.yoman.online/webhook/save-mail-address',
    validateMailQnique: 'https://n8n.yoman.online/webhook/validate-mail-uniqueness',
    deleteMailAddress: 'https://n8n.yoman.online/webhook/deactivate-mail-address',
};

// Sent on every call to the n8n mail webhooks, which check it with Header Auth.
export const getMailWorkflowRequestConfig = () => ({
    headers: process.env.N8N_WEBHOOK_TOKEN ? { 'X-N8N-Token': process.env.N8N_WEBHOOK_TOKEN } : {},
});

export const mailDomain = 'mail.yoman.online';
