const express = require('express');
const nodemailer = require('nodemailer');
const { authenticateApiKey } = require('../middleware/auth.middleware');
const { logger } = require('../utils/logger');

const router = express.Router();

// Apply authentication to all email routes
router.use(authenticateApiKey);

// Updated validation for SMTP config
const validateEmailWithSMTP = (req, res, next) => {
  const { to, subject, html, text, smtpConfig } = req.body;
  
  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return res.status(400).json({
      success: false,
      message: 'Valid email is required'
    });
  }
  
  if (!subject || subject.length === 0 || subject.length > 255) {
    return res.status(400).json({
      success: false,
      message: 'Subject is required and must be less than 255 characters'
    });
  }
  
  if (!html && !text) {
    return res.status(400).json({
      success: false,
      message: 'Either html or text content is required'
    });
  }

  // Validate SMTP config if provided
  if (smtpConfig) {
    const required = ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'];
    for (const field of required) {
      if (!smtpConfig[field]) {
        return res.status(400).json({
          success: false,
          message: `SMTP config missing required field: ${field}`
        });
      }
    }
  }
  
  next();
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

// Send email endpoint
router.post('/send', validateEmailWithSMTP, async (req, res) => {
  try {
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
});

// Bulk email endpoint
router.post('/send-bulk', validateEmailWithSMTP, async (req, res) => {
  try {
    const { recipients, subject, html, text, attachments, smtpConfig } = req.body;
    
    if (!Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Recipients array is required for bulk email'
      });
    }

    logger.info('Bulk email send request', {
      recipientCount: recipients.length,
      subject,
      hasAttachments: attachments && attachments.length > 0,
      hasCustomSMTP: !!smtpConfig
    });

    const emailHtml = html || (text ? `<p>${text.replace(/\n/g, '<br>')}</p>` : '');
    const results = [];
    const errors = [];

    // Send emails sequentially to avoid overwhelming SMTP server
    for (const recipient of recipients) {
      try {
        const result = await sendEmailWithConfig(recipient, subject, emailHtml, attachments, smtpConfig);
        results.push({
          to: recipient,
          success: true,
          messageId: result.messageId
        });
      } catch (error) {
        errors.push({
          to: recipient,
          success: false,
          error: error.message
        });
      }
    }

    logger.info('Bulk email completed', {
      total: recipients.length,
      successful: results.length,
      failed: errors.length,
      subject
    });

    res.status(200).json({
      success: true,
      message: `Bulk email completed: ${results.length} sent, ${errors.length} failed`,
      results: {
        successful: results,
        failed: errors
      }
    });

  } catch (error) {
    logger.error('Bulk email failed', {
      error: error.message,
      recipientCount: req.body.recipients?.length || 0,
      subject: req.body.subject
    });

    res.status(500).json({
      success: false,
      message: 'Bulk email failed',
      error: error.message
    });
  }
});

// Email service status endpoint
router.get('/status', (req, res) => {
  res.status(200).json({
    success: true,
    service: 'Email Service',
    status: 'operational',
    timestamp: new Date().toISOString(),
    smtp: {
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: process.env.SMTP_PORT || '587',
      secure: process.env.SMTP_SECURE === 'true'
    },
    features: {
      customSMTP: true,
      bulkEmail: true,
      attachments: true
    }
  });
});

module.exports = router;