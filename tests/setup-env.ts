// Se importa primero en cada test: variables mínimas y una DB inválida a propósito,
// para que ningún test pueda tocar datos reales.
process.env.AUTH_SECRET = "test-secret-0123456789abcdef-test";
process.env.DATABASE_URL = "postgresql://invalid:invalid@localhost/invalid";
export {};
