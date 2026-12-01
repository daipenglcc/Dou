const nodemailer = require('nodemailer')

const MAIL_FROM = process.env.MAIL_USER || '2808707765@qq.com'
const REPORT_EMAIL = process.env.REPORT_EMAIL || 'youhuabujianye@gmail.com'

const transporter = nodemailer.createTransport({
	host: 'smtp.qq.com',
	port: 587,
	secure: false,
	auth: {
		user: MAIL_FROM,
		pass: process.env.MAIL_PASS || 'hqmyyprqauygddfg'
	}
})

module.exports = {
	transporter,
	MAIL_FROM,
	REPORT_EMAIL
}
