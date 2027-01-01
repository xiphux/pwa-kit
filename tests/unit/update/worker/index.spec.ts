import { expect, it } from 'vitest';
import { installUpdates } from '../../../../src/update/worker/index.ts';
import { fakeScope } from '../../fake-worker-scope.ts';

it('takes over only when told to, and says which build it is', async () => {
  const { scope, fakes, fire, answer } = fakeScope();
  installUpdates(scope, { build: '1.2.3' });
  await fire('install');
  expect(await answer({ type: 'GET_BUILD' })).toBe('1.2.3');
  await fire('message', { data: { type: 'GET_BUILD' }, ports: [] });
  await fire('message', { data: 'other', ports: [] });
  expect(fakes.skipWaiting).not.toHaveBeenCalled();
  await fire('message', { data: { type: 'SKIP_WAITING' }, ports: [] });
  expect(fakes.skipWaiting).toHaveBeenCalledOnce();
  expect(scope).toHaveProperty('__PWA_KIT_BUILD__', '1.2.3');
});
