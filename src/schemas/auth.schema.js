const { z } = require('zod');

const emailSchema = z.string().trim().email('Escribe un correo válido.').max(254)
  .transform((email) => email.toLowerCase());
const passwordSchema = z.string().min(10, 'La contraseña debe tener al menos 10 caracteres.')
  .max(128)
  .refine((password) => /[A-Za-z]/.test(password) && /\d/.test(password), {
    message: 'La contraseña debe incluir por lo menos una letra y un número.'
  });

const registerSchema = z.object({
  businessName: z.string().trim().min(2).max(120),
  displayName: z.string().trim().min(2).max(100),
  email: emailSchema,
  password: passwordSchema
}).strict();

const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128)
}).strict();

const refreshSchema = z.object({
  refreshToken: z.string().min(40).max(100)
}).strict();

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(128),
  newPassword: passwordSchema
}).strict().refine((input) => input.currentPassword !== input.newPassword, {
  message: 'La nueva contraseña debe ser diferente a la actual.',
  path: ['newPassword']
});

const inviteSellerSchema = z.object({
  displayName: z.string().trim().min(2).max(100),
  email: emailSchema,
  password: passwordSchema
}).strict();

module.exports = {
  registerSchema,
  loginSchema,
  refreshSchema,
  changePasswordSchema,
  inviteSellerSchema
};
