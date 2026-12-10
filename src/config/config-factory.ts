import { PartnerConfig } from '.';
import kenyaConfig from './chis-ke';
import togoConfig from './chis-tg';
import civConfig from './chis-civ';
import maliConfig from './chis-ml';
import ugandaConfig from './chis-ug';
import logger from '../lib/logger';

export const CONFIG_MAP: { [key: string]: PartnerConfig } = {
  'CHIS-KE': kenyaConfig,
  'CHIS-TG': togoConfig,
  'CHIS-CIV': civConfig,
  'CHIS-ML': maliConfig,
  'CHIS-UG': ugandaConfig,
};

export default function getConfigByKey(key: string = 'CHIS-KE'): PartnerConfig {
  const usingKey = key.toUpperCase();
  logger.info({ config: usingKey }, 'Using configuration');
  const result = CONFIG_MAP[usingKey];
  if (!result) {
    const available = JSON.stringify(Object.keys(CONFIG_MAP));
    throw Error(`Failed to start: Cannot find configuration "${usingKey}". Configurations available are ${available}`);
  }

  return result;
}
