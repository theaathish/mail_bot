require('dotenv').config();
const { logger } = require('../../src/utils/logger');

// Middleware functions
const authenticateApiKey = (req) => {
  const apiKey = req.headers['x-api-key'] || req.headers['authorization']?.replace('Bearer ', '');
  
  if (!apiKey) {
    return { valid: false, error: 'API key required' };
  }

  const validApiKeys = process.env.API_KEYS?.split(',') || [];
  
  if (!validApiKeys.includes(apiKey)) {
    return { valid: false, error: 'Invalid API key' };
  }

  return { valid: true };
};

module.exports = async (req, res) => {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'GET') {
    res.status(405).json({
      success: false,
      message: 'Method not allowed'
    });
    return;
  }

  try {
    // Authenticate
    const authResult = authenticateApiKey(req);
    if (!authResult.valid) {
      logger.warn('Authentication failed', { error: authResult.error });
      res.status(401).json({
        success: false,
        message: authResult.error
      });
      return;
    }

    logger.info('SMTP config request');

    // Return SMTP configuration in multiple formats
    const smtpConfig = {
      SMTP_HOST: process.env.SMTP_HOST || 'smtp.gmail.com',
      SMTP_PORT: process.env.SMTP_PORT || '587',
      SMTP_SECURE: process.env.SMTP_SECURE || 'false',
      SMTP_USER: process.env.SMTP_USER || '',
      SMTP_PASS: process.env.SMTP_PASS || '',
      FROM_NAME: process.env.FROM_NAME || 'Company No-Reply'
    };

    // Format for easy copying
    const envFormat = Object.entries(smtpConfig)
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');

    res.status(200).json({
      success: true,
      message: 'SMTP configuration retrieved',
      config: smtpConfig,
      envFormat: envFormat,
      curlExample: `curl -X GET https://mailservice-tau.vercel.app/api/email/config -H "x-api-key: your-api-key"`,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    logger.error('Config retrieval failed', { error: error.message });

    res.status(500).json({
      success: false,
      message: 'Failed to retrieve configuration',
      error: error.message
    });
  }
};