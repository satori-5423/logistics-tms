import { fileURLToPath } from "node:url";
import type { AppModule, MdmPort } from "@logistics/contracts";
import { MdmRepository } from "./repository.ts";
import { registerMdmRoutes } from "./routes.ts";

export const mdmModule: AppModule = {
  name: "mdm",
  migrationsDir: fileURLToPath(new URL("../db/migrations", import.meta.url)),

  createPorts(base) {
    const repository = new MdmRepository(base.db);
    const port: MdmPort = {
      getCustomer: (tenantId, id) => repository.getCustomer(tenantId, id),
      getCustomerCredit: (tenantId, id) => repository.getCustomerCredit(tenantId, id),
      getWarehouse: (tenantId, id) => repository.getWarehouse(tenantId, id),
      listWarehouses: (tenantId) => repository.listWarehouses(tenantId),
      getItem: (tenantId, id) => repository.getItem(tenantId, id),
      getItemBySku: (tenantId, sku) => repository.getItemBySku(tenantId, sku),
      getDefaultCarrier: (tenantId) => repository.getDefaultCarrier(tenantId),
      getCarrier: (tenantId, id) => repository.getCarrier(tenantId, id),
      getActiveCarrierContract: (tenantId, id, on) =>
        repository.getActiveCarrierContract(tenantId, id, on),
      hasActiveCarrierQualification: (tenantId, carrierId, type, on) =>
        repository.hasActiveCarrierQualification(tenantId, carrierId, type, on),
      quoteCarrierRates: (tenantId, query) => repository.quoteCarrierRates(tenantId, query),
      itemNames: (tenantId, ids) => repository.names("item", tenantId, ids),
      customerNames: (tenantId, ids) => repository.names("customer", tenantId, ids),
      warehouseNames: (tenantId, ids) => repository.names("warehouse", tenantId, ids),
    };
    return { mdm: port };
  },

  registerRoutes(app, ctx) {
    registerMdmRoutes(app, ctx);
  },
};

export default mdmModule;
