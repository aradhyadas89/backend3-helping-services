import request from 'supertest';
import { app } from '../src/app';

describe('Partner Authentication & Profile API', () => {
  const testPartner = {
    partnerId: 'PTR-TEST-001',
    name: 'Rahul Sharma',
    email: 'rahul.partner@example.com',
    phone: '9876543210',
    transportMode: 'cycle',
    collegeRollNumber: 'CSE-2026-089',
    department: 'Computer Science',
    emergencyContactName: 'Anita Sharma',
    emergencyContactPhone: '9876543211',
  };

  it('should register a new partner and initialize virtual wallet', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send(testPartner);

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.partner.partnerId).toBe(testPartner.partnerId);
    expect(res.body.data.partner.email).toBe(testPartner.email);
    expect(res.body.data.token).toBeDefined();
  });

  it('should reject duplicate partner registration', async () => {
    await request(app).post('/api/v1/auth/register').send(testPartner);

    const duplicateRes = await request(app)
      .post('/api/v1/auth/register')
      .send(testPartner);

    expect(duplicateRes.status).toBe(409);
    expect(duplicateRes.body.success).toBe(false);
  });

  it('should generate passwordless login OTP and verify successfully', async () => {
    await request(app).post('/api/v1/auth/register').send(testPartner);

    const otpReqRes = await request(app)
      .post('/api/v1/auth/login/request-otp')
      .send({ email: testPartner.email });

    expect(otpReqRes.status).toBe(200);
    expect(otpReqRes.body.success).toBe(true);

    const otp = otpReqRes.body.data.simulatedOtp;
    expect(otp).toBeDefined();

    const verifyRes = await request(app)
      .post('/api/v1/auth/login/verify-otp')
      .send({ email: testPartner.email, otp });

    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.success).toBe(true);
    expect(verifyRes.body.data.token).toBeDefined();
    expect(verifyRes.body.data.partner.email).toBe(testPartner.email);
  });

  it('should reject invalid login OTP', async () => {
    await request(app).post('/api/v1/auth/register').send(testPartner);
    await request(app).post('/api/v1/auth/login/request-otp').send({ email: testPartner.email });

    const verifyRes = await request(app)
      .post('/api/v1/auth/login/verify-otp')
      .send({ email: testPartner.email, otp: '000000' });

    expect(verifyRes.status).toBe(400);
    expect(verifyRes.body.success).toBe(false);
  });

  it('should retrieve authenticated partner profile and allow profile updates', async () => {
    const regRes = await request(app).post('/api/v1/auth/register').send(testPartner);
    const token = regRes.body.data.token;

    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${token}`);

    expect(meRes.status).toBe(200);
    expect(meRes.body.data.partnerId).toBe(testPartner.partnerId);

    const updateRes = await request(app)
      .patch('/api/v1/auth/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Rahul S. Sharma', phone: '9988776655' });

    expect(updateRes.status).toBe(200);
    expect(updateRes.body.data.name).toBe('Rahul S. Sharma');
    expect(updateRes.body.data.phone).toBe('9988776655');
  });
});

