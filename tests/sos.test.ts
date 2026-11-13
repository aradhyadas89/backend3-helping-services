import request from 'supertest';
import { app } from '../src/app';

describe('Partner Issue Reporting & Emergency SOS API', () => {
  let partnerToken: string;
  const partnerId = 'PTR-SOS-001';

  beforeEach(async () => {
    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        partnerId,
        name: 'Sunil Verma',
        email: 'sunil.verma@example.com',
        phone: '9876543250',
        transportMode: 'cycle',
        emergencyContactName: 'Geeta Verma',
        emergencyContactPhone: '9876543251',
      });

    partnerToken = regRes.body.data.token;
  });

  it('should report an in-transit delivery issue', async () => {
    const issueRes = await request(app)
      .post('/api/v1/partner/issues')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        type: 'CAMPUS_GATE_CLOSED',
        severity: 'MEDIUM',
        description: 'Gate 3 is locked for night security. Taking alternate detour via Gate 1.',
        latitude: 28.5355,
        longitude: 77.391,
      });

    expect(issueRes.status).toBe(201);
    expect(issueRes.body.data.issueId).toBeDefined();
    expect(issueRes.body.data.status).toBe('OPEN');
  });

  it('should trigger emergency SOS broadcast', async () => {
    const sosRes = await request(app)
      .post('/api/v1/partner/sos')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        emergencyType: 'ACCIDENT',
        latitude: 28.5355,
        longitude: 77.391,
        batteryLevel: 45,
        description: 'Bicycle tire punctured near engineering block.',
      });

    expect(sosRes.status).toBe(201);
    expect(sosRes.body.data.type).toBe('SOS_EMERGENCY');
    expect(sosRes.body.data.severity).toBe('CRITICAL');
  });
});

