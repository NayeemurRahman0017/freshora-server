import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';

const userSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, 'Name is required'], trim: true },
    email: { type: String, required: [true, 'Email is required'], unique: true, lowercase: true, trim: true },
    password: { type: String, select: false },
    photoURL: { type: String, default: '' },
    role: { type: String, enum: ['admin', 'manager', 'customer'], default: 'customer' },
    isActive: { type: Boolean, default: true },
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store' },
    authProvider: { type: String, enum: ['local', 'google'], default: 'local' },
    // Better Auth core field (mapped by the auth config); this app never runs a
    // verification flow, so accounts are created already verified.
    emailVerified: { type: Boolean, default: false },
    resetTokenHash: { type: String, select: false },
    resetTokenExpires: { type: Date, select: false },
  },
  { timestamps: true }
);

userSchema.pre('save', async function () {
  if (this.isModified('password') && this.password) {
    this.password = await bcrypt.hash(this.password, 10);
  }
});

userSchema.methods.comparePassword = function (plain) {
  return this.password ? bcrypt.compare(plain, this.password) : false;
};

userSchema.methods.toJSON = function () {
  const o = this.toObject();
  delete o.password;
  delete o.resetTokenHash;
  delete o.resetTokenExpires;
  delete o.__v;
  return o;
};

export default mongoose.model('User', userSchema);