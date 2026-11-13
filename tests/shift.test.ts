import request from 'supertest';
import { app } from '../src/app';

describe('Partner Shift & Duty Roster API', () => {
  let partnerToken: string;
  const partnerId = 'PTR-SHIFT-001';

  beforeEach(async () => {
    const regRes = await request(app)
      .post('/api/v1/auth/register')
      .send({
        partnerId,
        name: 'Karan Mehra',
        email: 'karan.mehra@example.com',
        phone: '9876543240',
        transportMode: 'cycle',
      });

    partnerToken = regRes.body.data.token;
  });

  it('should start a shift, take a break, resume and end the shift', async () => {
    // 1. Clock in / Start Shift
    const startRes = await request(app)
      .post('/api/v1/partner/shift/start')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({
        batteryLevel: 92,
        latitude: 28.5355,
        longitude: 77.391,
      });

    expect(startRes.status).toBe(201);
    expect(startRes.body.data.status).toBe('active');

    // 2. Start Break
    const breakStart = await request(app)
      .post('/api/v1/partner/shift/break')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ action: 'start', reason: 'Lunch Break' });

    expect(breakStart.status).toBe(200);
    expect(breakStart.body.data.status).toBe('break');

    // 3. End Break
    const breakEnd = await request(app)
      .post('/api/v1/partner/shift/break')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ action: 'end' });

    expect(breakEnd.status).toBe(200);
    expect(breakEnd.body.data.status).toBe('active');

    // 4. Clock out / End Shift
    const endRes = await request(app)
      .post('/api/v1/partner/shift/end')
      .set('Authorization', `Bearer ${partnerToken}`)
      .send({ batteryLevel: 75 });

    expect(endRes.status).toBe(200);
    expect(endRes.body.data.status).toBe('completed');
  });
});

