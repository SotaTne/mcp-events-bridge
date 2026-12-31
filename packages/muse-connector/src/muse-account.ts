// Copyright (c) Meta Platforms, Inc. and affiliates.
// Licensed under the Apache License, Version 2.0. See LICENSE-APACHE.
//
// Changed: ported from the Muse Gadget SDK (Python) to TypeScript,
// and reduced to what sending a message needs.

const API_URL = 'https://api.muse.ai'
const API_TIMEOUT_MS = 15_000

/** What pairing a device with Muse gives. Keep it like a password: it can write to your Muse. */
export interface MusePairing {
  /** The ID the device was paired under. */
  nodeId: string
  /** Opens connections, for about 4 hours. */
  accessToken: string
  /** Gets the next access token, once. Each refresh gives a new one. */
  refreshToken: string
  /** The Gadget SDK token the device was paired with. */
  sdkToken: string
}

/** The machine in the cloud that someone's Muse runs on, and the token to connect to it. */
export interface MuseVm {
  id: string
  token: string
}

/**
 * Gets new tokens for a pairing. Save the answer in place of the old one, which stops working.
 *
 * Run it every 3 hours, and in one place only. Muse takes the newest refresh token and the one
 * before it, so two places that refresh the same pairing can lose it for good. If the answer never
 * came or could not be saved, refresh the old pairing once more.
 */
export async function refreshMusePairing(pairing: MusePairing): Promise<MusePairing> {
  // Some pairings already have the prefix, and Muse refuses it twice.
  const refreshToken = pairing.refreshToken.split(':').at(-1)
  const response = await callApi('/device_token/refresh', `hatch_refresh:${refreshToken}`, {
    device_id: pairing.nodeId,
    sdk_token: pairing.sdkToken,
  })
  if (response.status === 401) {
    throw new Error('Muse no longer takes this pairing. Pair the device again')
  }
  assertOk(response, 'refresh the pairing')
  const answer = (await response.json()) as RefreshAnswer & { payload?: RefreshAnswer }
  const { access_token, refresh_token } = answer.payload ?? answer
  if (!access_token || !refresh_token) {
    throw new Error('Muse refreshed the pairing without giving both new tokens')
  }
  return { ...pairing, accessToken: access_token, refreshToken: refresh_token }
}

interface RefreshAnswer {
  access_token?: string
  refresh_token?: string
}

/** The VM of the Muse this account uses by default. */
export async function findVm({ accessToken }: MusePairing): Promise<MuseVm> {
  const response = await callApi('/fetch_vms', accessToken)
  if (response.status === 401) {
    throw new Error('The access token of the Muse pairing has expired. Run refreshMusePairing')
  }
  assertOk(response, 'find your Muse')
  const { vm_list: vms = [] } = (await response.json()) as { vm_list?: ListedVm[] }
  const vm = vms.find((listed) => listed.default) ?? vms[0]
  if (!vm) throw new Error('This account has no Muse to connect to')
  return { id: vm.vm_id || new URL(vm.vm_url).hostname.split('.')[0]!, token: vm.vm_auth_token }
}

interface ListedVm {
  vm_id?: string
  vm_url: string
  vm_auth_token: string
  default?: boolean
}

/** Resolves once Muse has taken the request. Waking up goes on after that. */
export async function wakeVm({ accessToken }: MusePairing, { id }: MuseVm): Promise<void> {
  assertOk(await callApi('/vm/wake', accessToken, { vm_id: id }), 'wake up')
}

/** Posts the body as JSON, or gets without one. */
function callApi(path: string, token: string, body?: object): Promise<Response> {
  return fetch(API_URL + path, {
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-API-Version': '1.0.0',
    },
    ...(body && { method: 'POST', body: JSON.stringify(body) }),
    // Following one could hand the token to someone else.
    redirect: 'manual',
    signal: AbortSignal.timeout(API_TIMEOUT_MS),
  })
}

function assertOk({ ok, status }: Response, task: string): void {
  if (!ok) throw new Error(`Muse did not ${task}: HTTP ${status}`)
}
