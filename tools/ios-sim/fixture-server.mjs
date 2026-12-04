// Serves one test file over HTTPS with CORS, using the repo's dev certificate (certs/), so the page
// on HOST_URL can fetch it without mixed content. Usage: node fixture-server.mjs <file> [port]
import { createServer } from 'node:https'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const [file, port = '4730'] = process.argv.slice(2)
const certs = (name) => readFileSync(fileURLToPath(new URL(`../../certs/${name}`, import.meta.url)))
const body = readFileSync(file)
createServer({ cert: certs('dev-cert.pem'), key: certs('dev-key.pem') }, (request, response) => {
  response.writeHead(200, { 'content-type': 'audio/ogg', 'access-control-allow-origin': '*', 'content-length': body.length })
  response.end(request.method === 'HEAD' ? undefined : body)
}).listen(Number(port), '127.0.0.1', () => console.log(`fixture on https://localhost:${port}/`))
