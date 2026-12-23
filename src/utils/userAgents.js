const userAgents = [
	'Mozilla/5.0 (iPhone; CPU iPhone OS 17_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) EdgiOS/121.0.2277.107 Version/17.0 Mobile/15E148 Safari/604.1'
]

function getRandomUA() {
	const index = Math.floor(Math.random() * userAgents.length)
	return userAgents[index]
}

module.exports = { getRandomUA }
