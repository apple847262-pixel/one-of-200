// The desktop worker gets a new loopback port each time it starts. The local
// server owns the archive so the browser origin never determines its lifetime.
export function createLibrary(config) {
  const nonce = config?.nonce
  if (typeof nonce !== 'string' || !nonce) throw new Error('Invalid local session.')

  async function send(body) {
    const response = await fetch('/api/history', {
      method: 'POST', mode: 'same-origin', redirect: 'error', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Performance': nonce },
      body
    })
    const data = await response.json().catch(() => null)
    if (!response.ok) {
      const message = typeof data?.error === 'string' && data.error.trim()
      throw new Error(message || 'Local history request failed (' + response.status + ').')
    }
    if (!data || !Object.hasOwn(data, 'result'))
      throw new Error('Invalid local history response.')
    return data.result
  }

  // Snapshot the current turn before queueing it. A slow write must not
  // overwrite a later edit or recreate a conversation after removal.
  let tail = Promise.resolve()
  async function request(payload) {
    const body = JSON.stringify(payload)
    const next = tail.then(() => send(body))
    tail = next.catch(() => {})
    return next
  }

  return {
    list: () => request({action: 'list'}),
    get: id => request({action: 'get', id}),
    put: ({id, title, updatedAt, runs}) =>
      request({action: 'put', chat: {id, title, updatedAt, runs}}),
    remove: id => request({action: 'remove', id})
  }
}
