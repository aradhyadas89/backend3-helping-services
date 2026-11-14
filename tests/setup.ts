import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import { env } from '../src/config/env';
import { connectDB, closeDB } from '../src/config/database';

let mongoServer: MongoMemoryServer;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.MONGOMS_STARTUP_TIMEOUT = '60000';
  mongoServer = await MongoMemoryServer.create();
  const uri = mongoServer.getUri();

  env.MONGODB_URL = uri;
  env.MONGODB_PARTNER_URL = uri;
  env.MONGODB_ANALYTICS_URL = uri;
  env.MONGODB_CORE_URL = uri;
  env.MONGODB_CATALOG_URL = uri;

  await connectDB();
});

afterAll(async () => {
  await closeDB();
  if (mongoServer) {
    await mongoServer.stop();
  }
});

afterEach(async () => {
  if (mongoose.connection.readyState === 1) {
    const collections = mongoose.connection.collections;
    for (const key of Object.keys(collections)) {
      await collections[key].deleteMany({});
    }
  }
});
