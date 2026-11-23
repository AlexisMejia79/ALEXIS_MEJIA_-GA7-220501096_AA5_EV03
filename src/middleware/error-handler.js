const AppError = require('../errors/app-error');

function notFoundHandler(req, res) {
  res.status(404).json({
    error: {
      message: `No existe la ruta ${req.method} ${req.originalUrl}.`
    }
  });
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) {
    return next(error);
  }

  if (error instanceof AppError) {
    return res.status(error.statusCode).json({
      error: {
        message: error.message,
        ...(error.details ? { details: error.details } : {})
      }
    });
  }

  if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
    return res.status(400).json({
      error: { message: 'El cuerpo de la solicitud debe contener JSON válido.' }
    });
  }

  console.error('Error al procesar la solicitud:', error);
  return res.status(500).json({
    error: { message: 'Ocurrió un error interno. Intenta de nuevo.' }
  });
}

module.exports = { notFoundHandler, errorHandler };
