import { TypeOrmModuleOptions } from '@nestjs/typeorm';
import { ConfigService } from '@nestjs/config';
import { join } from 'path';

/**
 * Configuración de TypeORM para el arranque de la aplicación.
 * Habilita synchronize automáticamente solo cuando NODE_ENV === 'development'
 * (desactivable con DB_SYNCHRONIZE=false) y lo mantiene estrictamente en false en producción.
 */
export const getTypeOrmConfig = (
  configService: ConfigService,
): TypeOrmModuleOptions => {
  const isDevelopment = configService.get('NODE_ENV') === 'development';

  return {
    type: 'mysql',
    host: configService.get('DB_HOST'),
    port: parseInt(configService.get('DB_PORT'), 10) || 3306,
    username: configService.get('DB_USERNAME'),
    password: configService.get('DB_PASSWORD'),
    database: configService.get('DB_DATABASE'),
    charset: 'utf8mb4',
    // Optimizaciones de pool y reconexión
    connectorPackage: 'mysql2',
    extra: {
      charset: 'utf8mb4',
      connectionLimit: 5, // Reducimos un poco para evitar saturación de hilos
      waitForConnections: true,
      queueLimit: 0,
      connectTimeout: 30000,
      enableKeepAlive: true,
      keepAliveInitialDelay: 0,
    },
    migrations: [join(__dirname, '../../migrations/*{.ts,.js}')],
    migrationsTableName: 'typeorm_migrations',
    migrationsRun: configService.get('DB_RUN_MIGRATIONS') !== 'false',
    // Creación automática de tablas habilitada solo en desarrollo
    synchronize:
      isDevelopment && configService.get('DB_SYNCHRONIZE') !== 'false',
    // Carga automática únicamente de las entidades registradas en los módulos
    autoLoadEntities: true,
    logging: isDevelopment,
  };
};
