const mongoose = require('mongoose');
let cached = global.__mongo || (global.__mongo = { conn: null, promise: null });
module.exports = async function connect() {
  if (cached.conn && mongoose.connection.readyState === 1) return cached.conn;
  if (!process.env.MONGO_URI) throw new Error('MONGO_URI not configured');
  if (!cached.promise) {
    cached.promise = mongoose.connect(process.env.MONGO_URI, { dbName: process.env.MONGO_DB || 'skarduride', serverSelectionTimeoutMS: 8000, maxPoolSize: 5 })
      .catch(e => { cached.promise = null; throw e; });
  }
  cached.conn = await cached.promise;
  return cached.conn;
};
