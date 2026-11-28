import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { buildApp } from '../src/app.js';
describe('HomeSentinel Server Integration Tests', () => {
    let app;
    let token;
    let deviceId;
    beforeAll(async () => {
        const built = await buildApp({ DATABASE_PATH: ':memory:' });
        app = built.app;
        await app.ready();
    });
    afterAll(async () => {
        await app.close();
    });
    it('rejects unauthenticated requests to /api/devices', async () => {
        const res = await app.inject({ method: 'GET', url: '/api/devices' });
        expect(res.statusCode).toBe(401);
    });
    it('logs in with default admin credentials', async () => {
        const res = await app.inject({
            method: 'POST',
            url: '/api/auth/login',
            payload: { username: 'admin', password: 'homesentinel' },
        });
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.token).toBeTruthy();
        expect(body.user.username).toBe('admin');
        expect(body.user.role).toBe('ADMIN');
        token = body.token;
    });
    it('enrolls a device with a single-use enrollment code', async () => {
        const codeRes = await app.inject({
            method: 'POST',
            url: '/api/enrollment/code',
            headers: { Authorization: `Bearer ${token}` },
            payload: { hostname: 'CHILD-PC-1' },
        });
        expect(codeRes.statusCode).toBe(200);
        const { code } = codeRes.json();
        expect(code).toHaveLength(6);
        const enrollRes = await app.inject({
            method: 'POST',
            url: '/api/enrollment',
            payload: { code, name: "Ian's PC", hostname: 'CHILD-PC-1' },
        });
        expect(enrollRes.statusCode).toBe(200);
        const enrolled = enrollRes.json();
        expect(enrolled.deviceId).toBeTruthy();
        expect(enrolled.credential).toBeTruthy();
        deviceId = enrolled.deviceId;
        // Re-using the same code must fail
        const reuseRes = await app.inject({
            method: 'POST',
            url: '/api/enrollment',
            payload: { code, name: 'Duplicate', hostname: 'CHILD-PC-2' },
        });
        expect(reuseRes.statusCode).toBe(401);
    });
    it('locks and unlocks a device, and supports one-time unlock codes', async () => {
        const lockRes = await app.inject({
            method: 'POST',
            url: `/api/devices/${deviceId}/lock`,
            headers: { Authorization: `Bearer ${token}` },
            payload: { lockType: 'TIMED', durationMinutes: 30, reason: 'Bedtime' },
        });
        expect(lockRes.statusCode).toBe(200);
        expect(lockRes.json().policy.lockState).toBe('LOCKED');
        // Create one-time unlock code
        const ucRes = await app.inject({
            method: 'POST',
            url: `/api/devices/${deviceId}/unlock-code`,
            headers: { Authorization: `Bearer ${token}` },
        });
        expect(ucRes.statusCode).toBe(200);
        const { code } = ucRes.json();
        // Wrong code fails
        const badRedeem = await app.inject({
            method: 'POST',
            url: `/api/devices/${deviceId}/redeem-unlock-code`,
            payload: { code: '000000' },
        });
        expect(badRedeem.statusCode).toBe(403);
        // Valid code unlocks
        const goodRedeem = await app.inject({
            method: 'POST',
            url: `/api/devices/${deviceId}/redeem-unlock-code`,
            payload: { code },
        });
        expect(goodRedeem.statusCode).toBe(200);
        // Reusing unlock code fails
        const reuseRedeem = await app.inject({
            method: 'POST',
            url: `/api/devices/${deviceId}/redeem-unlock-code`,
            payload: { code },
        });
        expect(reuseRedeem.statusCode).toBe(403);
    });
    it('creates and stops a screen session and records audit events', async () => {
        const startRes = await app.inject({
            method: 'POST',
            url: '/api/screens/sessions',
            headers: { Authorization: `Bearer ${token}` },
            payload: { deviceId, displayId: 'primary', qualityPreset: 'BALANCED' },
        });
        expect(startRes.statusCode).toBe(200);
        const session = startRes.json();
        expect(session.status).toBe('CONNECTING');
        const stopRes = await app.inject({
            method: 'DELETE',
            url: `/api/screens/sessions/${session.id}`,
            headers: { Authorization: `Bearer ${token}` },
        });
        expect(stopRes.statusCode).toBe(200);
        expect(stopRes.json().status).toBe('COMPLETED');
        const auditRes = await app.inject({
            method: 'GET',
            url: '/api/audit',
            headers: { Authorization: `Bearer ${token}` },
        });
        expect(auditRes.statusCode).toBe(200);
        const events = auditRes.json();
        expect(events.length).toBeGreaterThan(3);
    });
});
//# sourceMappingURL=server.test.js.map