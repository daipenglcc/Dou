const ORIGIN = 'http://117.72.203.36:7777'

export async function onRequest(context) {
	const { request } = context
	const incomingUrl = new URL(request.url)
	const targetUrl = `${ORIGIN}${incomingUrl.pathname}${incomingUrl.search}`

	const headers = new Headers(request.headers)
	headers.delete('host')
	headers.set('X-Forwarded-Proto', 'https')
	headers.set('X-Forwarded-Host', incomingUrl.host)

	const init = {
		method: request.method,
		headers,
		redirect: 'manual'
	}
	if (request.method !== 'GET' && request.method !== 'HEAD') {
		init.body = request.body
	}

	const upstream = await fetch(targetUrl, init)
	return new Response(upstream.body, {
		status: upstream.status,
		statusText: upstream.statusText,
		headers: upstream.headers
	})
}
