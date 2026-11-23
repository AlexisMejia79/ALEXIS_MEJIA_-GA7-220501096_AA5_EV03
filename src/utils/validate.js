const AppError = require('../errors/app-error');

function validate(schema, input) {
  const result = schema.safeParse(input);

  if (!result.success) {
    throw new AppError(400, 'Revisa los datos enviados.', result.error.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message
    })));
  }

  return result.data;
}

module.exports = validate;
