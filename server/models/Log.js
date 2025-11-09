const mongoose = require('mongoose');

const LogSchema = new mongoose.Schema({
  roomId: { type: String, required: true, index: true },
  timestamp: { type: Date, default: Date.now },
  event: { type: String },
  file: {
    name: String,
    size: Number,
    type: String
  },
  status: { type: String },
  metadata: mongoose.Schema.Types.Mixed
});

module.exports = mongoose.model('Log', LogSchema);
