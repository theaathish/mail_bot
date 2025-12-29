require('dotenv').config();
const nodemailer = require('nodemailer');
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

const validateEmailRequest = (body) => {
  const { to, subject, html, text, smtpConfig } = body;
  
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return { valid: false, error: 'Valid email is required' };
  }
  
  if (!subject || subject.length === 0 || subject.length > 255) {
    return { valid: false, error: 'Subject is required and must be less than 255 characters' };
  }
  
  if (!html && !text) {
    return { valid: false, error: 'Either html or text content is required' };
  }

  // Validate SMTP config if provided
  if (smtpConfig) {
    const required = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'];
    for (const field of required) {
      if (!smtpConfig[field]) {
        return { valid: false, error: `SMTP config missing required field: ${field}` };
      }
    }
  }
  
  return { valid: true };
};

const sendEmailWithConfig = async (to, subject, html, attachments = [], smtpConfig = null) => {
  try {
    // Use provided SMTP config or fall back to environment variables
    const config = smtpConfig || {
      SMTP_HOST: process.env.SMTP_HOST || 'smtp.gmail.com',
      SMTP_PORT: process.env.SMTP_PORT || '587',
      SMTP_SECURE: process.env.SMTP_SECURE === 'true',
      SMTP_USER: process.env.SMTP_USER || '',
      SMTP_PASS: process.env.SMTP_PASS || '',
      FROM_NAME: process.env.FROM_NAME || 'Company No-Reply'
    };

    logger.info('Creating SMTP transporter', {
      host: config.SMTP_HOST,
      port: config.SMTP_PORT,
      secure: config.SMTP_SECURE,
      user: config.SMTP_USER ? config.SMTP_USER.substring(0, 5) + '...' : 'none'
    });

    const transporter = nodemailer.createTransport({
      host: config.SMTP_HOST,
      port: parseInt(config.SMTP_PORT, 10),
      secure: config.SMTP_SECURE === 'true' || config.SMTP_SECURE === true,
      auth: {
        user: config.SMTP_USER,
        pass: config.SMTP_PASS,
      },
      // Additional options for better compatibility
      tls: {
        rejectUnauthorized: false, // Allow self-signed certificates
        ciphers: 'SSLv3'
      },
      connectionTimeout: 60000, // 60 seconds
      greetingTimeout: 30000, // 30 seconds
      socketTimeout: 60000, // 60 seconds
      debug: true, // Enable debug for troubleshooting
      logger: true
    });

    const info = await transporter.sendMail({
      from: `"${config.FROM_NAME}" <${config.SMTP_USER}>`,
      to,
      subject,
      html,
      attachments,
    });

    return {
      success: true,
      messageId: info.messageId,
      status: 'sent',
      usedConfig: {
        SMTP_HOST: config.SMTP_HOST,
        SMTP_PORT: config.SMTP_PORT,
        SMTP_SECURE: config.SMTP_SECURE,
        SMTP_USER: config.SMTP_USER,
        FROM_NAME: config.FROM_NAME
      }
    };
  } catch (error) {
    logger.error('Error sending email:', error);
    throw new Error('Failed to send email: ' + error.message);
  }
};

module.exports = async (req, res) => {
  // Set CORS headers
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-api-key');

  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }

  if (req.method !== 'POST') {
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

    // Validate request
    const validationResult = validateEmailRequest(req.body);
    if (!validationResult.valid) {
      logger.warn('Validation failed', { error: validationResult.error });
      res.status(400).json({
        success: false,
        message: validationResult.error
      });
      return;
    }

    const { to, subject, html, text, attachments, smtpConfig } = req.body;
    
    logger.info('Email send request', {
      to,
      subject,
      hasAttachments: attachments && attachments.length > 0,
      hasCustomSMTP: !!smtpConfig
    });

    // Convert text to HTML if no HTML provided
    const emailHtml = html || (text ? `<p>${text.replace(/\n/g, '<br>')}</p>` : '');

    const result = await sendEmailWithConfig(to, subject, emailHtml, attachments, smtpConfig);
    
    logger.info('Email sent successfully', {
      messageId: result.messageId,
      to,
      subject
    });

    res.status(200).json({
      success: true,
      message: 'Email sent successfully',
      messageId: result.messageId,
      config: result.usedConfig,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    logger.error('Failed to send email', {
      error: error.message,
      to: req.body.to,
      subject: req.body.subject
    });

    res.status(500).json({
      success: false,
      message: 'Failed to send email',
      error: error.message
    });
  }
};