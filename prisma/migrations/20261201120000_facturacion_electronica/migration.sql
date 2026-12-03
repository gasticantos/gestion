-- Facturación electrónica (ARCA)
ALTER TABLE "Cliente" ADD COLUMN "condicionIva" TEXT,
ADD COLUMN "cuit" TEXT,
ADD COLUMN "domicilio" TEXT;

ALTER TABLE "Configuracion" ADD COLUMN "arcaSign" TEXT,
ADD COLUMN "arcaToken" TEXT,
ADD COLUMN "arcaTokenVence" TIMESTAMP(3),
ADD COLUMN "cuit" TEXT,
ADD COLUMN "domicilioFiscal" TEXT,
ADD COLUMN "ingresosBrutos" TEXT,
ADD COLUMN "inicioActividades" TEXT,
ADD COLUMN "razonSocial" TEXT;

ALTER TABLE "Producto" ADD COLUMN "alicuotaIva" DOUBLE PRECISION NOT NULL DEFAULT 21;

CREATE TABLE "FacturaElectronica" (
    "id" SERIAL NOT NULL,
    "negocioId" INTEGER NOT NULL DEFAULT 1,
    "ventaId" INTEGER,
    "cbteTipo" INTEGER NOT NULL,
    "puntoVenta" INTEGER NOT NULL,
    "numero" INTEGER NOT NULL,
    "fecha" TEXT NOT NULL,
    "cae" TEXT NOT NULL,
    "caeVence" TEXT NOT NULL,
    "docTipo" INTEGER NOT NULL,
    "docNro" TEXT NOT NULL,
    "receptorNombre" TEXT NOT NULL,
    "receptorDomicilio" TEXT,
    "condicionIvaReceptor" INTEGER NOT NULL,
    "neto" DOUBLE PRECISION NOT NULL,
    "iva" DOUBLE PRECISION NOT NULL,
    "total" DOUBLE PRECISION NOT NULL,
    "items" JSONB NOT NULL,
    "ivas" JSONB NOT NULL,
    "facturaAnuladaId" INTEGER,
    "usuarioNombre" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FacturaElectronica_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "FacturaElectronica_facturaAnuladaId_key" ON "FacturaElectronica"("facturaAnuladaId");
CREATE INDEX "FacturaElectronica_negocioId_createdAt_idx" ON "FacturaElectronica"("negocioId", "createdAt");
CREATE INDEX "FacturaElectronica_ventaId_idx" ON "FacturaElectronica"("ventaId");
CREATE UNIQUE INDEX "FacturaElectronica_negocioId_puntoVenta_cbteTipo_numero_key" ON "FacturaElectronica"("negocioId", "puntoVenta", "cbteTipo", "numero");

ALTER TABLE "FacturaElectronica" ADD CONSTRAINT "FacturaElectronica_negocioId_fkey" FOREIGN KEY ("negocioId") REFERENCES "Negocio"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FacturaElectronica" ADD CONSTRAINT "FacturaElectronica_ventaId_fkey" FOREIGN KEY ("ventaId") REFERENCES "Venta"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FacturaElectronica" ADD CONSTRAINT "FacturaElectronica_facturaAnuladaId_fkey" FOREIGN KEY ("facturaAnuladaId") REFERENCES "FacturaElectronica"("id") ON DELETE SET NULL ON UPDATE CASCADE;
