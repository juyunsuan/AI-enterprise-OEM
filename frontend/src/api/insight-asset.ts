import { endpoints } from "@enterprise/contracts";
import type {
  AssetInstrumentRow,
  AssetImportBatchRow,
  AssetNewsRow,
  AssetPortfolioRow,
  AssetQuoteRow,
  AssetValuationRow,
  CreditLoanRow,
  CreditSnapshotRow,
} from "@enterprise/contracts";
import { endpoint } from "./endpoint";

export type {
  AssetInstrumentRow,
  AssetImportBatchRow,
  AssetNewsRow,
  AssetPortfolioRow,
  AssetQuoteRow,
  AssetValuationRow,
  CreditLoanRow,
  CreditSnapshotRow,
};

export const insightAssetApi = {
  parseFile: endpoint(endpoints.InsightAsset_parseFile, { timeoutMs: 180000 }),
  instruments: endpoint(endpoints.InsightAsset_listInstruments),
  saveInstrument: endpoint(endpoints.InsightAsset_saveInstrument),
  removeInstrument: endpoint(endpoints.InsightAsset_removeInstrument),
  importQuotes: endpoint(endpoints.InsightAsset_importQuotes, {
    timeoutMs: 120000,
  }),
  quotes: endpoint(endpoints.InsightAsset_listQuotes),
  importValuations: endpoint(endpoints.InsightAsset_importValuations, {
    timeoutMs: 120000,
  }),
  valuations: endpoint(endpoints.InsightAsset_listValuations),
  importNews: endpoint(endpoints.InsightAsset_importNews, {
    timeoutMs: 120000,
  }),
  news: endpoint(endpoints.InsightAsset_listNews),
  portfolios: endpoint(endpoints.InsightAsset_listPortfolios),
  savePortfolio: endpoint(endpoints.InsightAsset_savePortfolio),
  removePortfolio: endpoint(endpoints.InsightAsset_removePortfolio),
  imports: endpoint(endpoints.InsightAsset_listImports),
  creditSnapshots: endpoint(endpoints.InsightCredit_listSnapshots),
  importLoans: endpoint(endpoints.InsightCredit_importLoans, {
    timeoutMs: 180000,
  }),
  creditLoans: endpoint(endpoints.InsightCredit_listLoans),
  removeCreditSnapshot: endpoint(endpoints.InsightCredit_removeSnapshot),
};
