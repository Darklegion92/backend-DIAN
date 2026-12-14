# Contrato Estándar del Servicio Externo de Sucursales (RADIAN)

Este documento define el contrato HTTP/JSON estándar que debe exponer el servicio de cada sucursal para integrarse con el módulo de **Automatización RADIAN** de `backend/`.

---

## 1. Estrategias de Autenticación Soportadas (`auth_type`)

Cada sucursal registrada en `company_branches` configura su `auth_type` y credenciales cifradas (`AES-256-GCM`):

1. **`LOGIN_TOKEN`**
   - El backend realiza primero una petición de autenticación:
     ```http
     POST {authLoginUrl}
     Content-Type: application/json

     {
       "username": "<usuario>",
       "password": "<contraseña>"
     }
     ```
   - Respuesta esperada (`200 OK`):
     ```json
     {
       "access_token": "<jwt_token>",
       "expires_in": 3600
     }
     ```
     *(También se aceptan los campos `token` o `data.access_token` / `data.token`).*
   - En las peticiones siguientes se envía el encabezado:
     `Authorization: Bearer <jwt_token>`

2. **`BEARER`**
   - Se envía directamente:
     `Authorization: Bearer <token>`

3. **`API_KEY`**
   - Se envía el encabezado configurado (por defecto `X-API-Key`):
     `X-API-Key: <apiKey>`

4. **`BASIC`**
   - Se envía autenticación básica HTTP:
     `Authorization: Basic base64(username:password)`

---

## 2. Endpoint de Salud / Prueba de Conexión

Utilizado por el botón **"Probar Conexión"** (`POST /api/companies/:companyId/branches/:branchId/test-connection`).

### Request
```http
GET {serviceUrl}/health
# Opcionalmente con código de empresa para validar la base Firebird correspondiente:
GET {serviceUrl}/health?companyCode=002
```
*(Con los headers de autenticación correspondientes).*

### Response (`200 OK`)
```json
{
  "success": true,
  "status": "ok",
  "branchCode": "CAMPINA",
  "branchName": "Autoservicio La Campiña Patios"
}
```

---

## 3. Endpoint de Consulta de Documentos (Facturas de Compra)

Utilizado por el orquestador en la fase `FETCHING_BRANCHES` dentro del rango de fechas programado por el usuario en la interfaz.

### Request
```http
GET {serviceUrl}/documents?companyNit=901429119&dateFrom=2026-11-18&dateTo=2026-11-18&page=1&limit=500
```

### Query Parameters
| Parámetro | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `companyNit` | `string` | Sí | NIT de la empresa receptora/compradora (sin DV). |
| `companyCode` | `string` | No | Código de empresa (ej. `001`, `002`) para seleccionar dinámicamente la carpeta de la base Firebird (`C:/sysplus/datos/<companyCode>/SYSPLUS.FDB`). También se acepta el alias `empresa`. |
| `dateFrom` | `string` | Sí | Fecha inicial del rango (`YYYY-MM-DD`). |
| `dateTo` | `string` | Sí | Fecha final del rango (`YYYY-MM-DD`). |
| `page` | `number` | No (default `1`) | Número de página (1-indexed). |
| `limit` | `number` | No (default `500`, máx `1000`) | Cantidad de registros por página. |

### Response (`200 OK`)
```json
{
  "success": true,
  "branchCode": "CAMPINA",
  "branchName": "Autoservicio La Campiña Patios",
  "pagination": {
    "page": 1,
    "limit": 500,
    "total": 2,
    "totalPages": 1
  },
  "data": [
    {
      "externalId": "COMP-2026-000197",
      "prefix": "FE",
      "number": "197",
      "fullNumber": "FE197",
      "supplierDocument": "1092346826",
      "supplierName": "JOHN EDINSON SANABRIA SISA",
      "issueDate": "2026-11-18",
      "subtotal": 804033.68,
      "taxAmount": 152766.37,
      "otherTaxesAmount": 13824.00,
      "taxesBreakdown": {
        "ica": 0,
        "ic": 0,
        "inc": 0,
        "timbre": 0,
        "incBolsas": 0,
        "inCarbono": 0,
        "inCombustibles": 0,
        "icDatos": 0,
        "icl": 0,
        "inpp": 13824.00,
        "ibua": 0,
        "icui": 0
      },
      "retentionsBreakdown": {
        "reteIva": 0,
        "reteRenta": 0,
        "reteIca": 0
      },
      "totalAmount": 970624.05,
      "paymentForm": "2",
      "cufe": "26bacfaec2285f7feb811984af13dcf10f9eb93c719d10c1e7e7b9e104c1a5fa98e399622b1381edc1352ba81f6ca279"
    }
  ]
}
```

### Especificación de Campos por Documento (`data[]`)

| Campo | Tipo | Obligatorio | Descripción |
|---|---|---|---|
| `prefix` | `string` | Recomendado | Prefijo de la factura (ej. `FE`, `313`, `709`). |
| `number` | `string` | Sí (o `fullNumber`) | Número o folio de la factura. |
| `fullNumber` | `string` | Opcional | Prefijo + número concatenado (si no se envía, el backend usa `prefix + number`). |
| `supplierDocument` | `string` | Sí | NIT o cédula del emisor/proveedor (sin DV). |
| `supplierName` | `string` | Opcional | Razón social o nombre del proveedor. |
| `issueDate` | `string` | Sí | Fecha de emisión en formato `YYYY-MM-DD` (también soporta `DD-MM-YYYY` o ISO). |
| `subtotal` | `number` | Opcional | Base gravable / subtotal antes de impuestos. |
| `taxAmount` | `number` | Sí | Valor del IVA (`0` si es exento/no responsable). |
| `otherTaxesAmount` | `number` | Sí* | Suma de impuestos adicionales (`ICUI`, `IBUA`, `INPP`, `INC`, `ICA`, etc.). *Si se omite pero viene `taxesBreakdown`, el backend suma automáticamente sus propiedades.* |
| `taxesBreakdown` | `object` | Opcional | Desglose de impuestos adicionales (`ica`, `ic`, `inc`, `timbre`, `incBolsas`, `inCarbono`, `inCombustibles`, `icDatos`, `icl`, `inpp`, `ibua`, `icui`). |
| `retentionsBreakdown` | `object` | Opcional | Desglose de retenciones (`reteIva`, `reteRenta`, `reteIca`). |
| `totalAmount` | `number` | Sí | Valor total de la factura. |
| `paymentForm` | `string` | Opcional | `"1"` = Contado, `"2"` = Crédito. |
| `cufe` | `string` | Opcional | CUFE del documento electrónico. |
| `externalId` | `string` | Opcional | Identificador interno del documento en el ERP de la sucursal. |

---

## 4. Códigos de Respuesta HTTP Esperados

- `200 OK`: Consulta exitosa.
- `401 Unauthorized` / `403 Forbidden`: Credenciales inválidas o token expirado (para `LOGIN_TOKEN`, si responde `401`, el cliente refresca el token e intenta una vez más).
- `400 Bad Request` / `500 Internal Server Error`: Error en parámetros o falla interna de la sucursal (el lote registra el error en `branch_sync_summary` y continúa con las demás sucursales).
