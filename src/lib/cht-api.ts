import _ from 'lodash';
import { AxiosInstance } from 'axios';
import ChtSession from './cht-session';
import { Config, ContactType } from '../config';
import { DateTime } from 'luxon';
import { UserPayload } from '../services/user-payload';
import { OidcUserPayload } from '../services/oidc-user-payload';
import logger from './logger';

export type PlacePayload = {
  name: string;
  type: string;
  contact_type: string;
  contact: {
    name: string;
    type: string;
    contact_type: string;
    [key: string]: any;
  };
  parent?: string;
  [key: string]: any;
};

export type CreatedPlaceResult = {
  placeId: string;
  placeIds?: string[];
  contactId?: string;
};

export type CouchDoc = {
  _id: string;
};

export type UserInfo = {
  username: string;
  place?: CouchDoc[] | CouchDoc | string[] | string;
  roles?: string[];
};

export class ChtApi {
  public readonly chtSession: ChtSession;
  private axiosInstance: AxiosInstance;

  constructor(session: ChtSession) {
    this.chtSession = session;
    this.axiosInstance = session.axiosInstance;
  }

  async createPlace(payload: PlacePayload): Promise<CreatedPlaceResult> {
    const url = `api/v1/places`;
    logger.info({ url }, 'axios.post');
    const resp = await this.axiosInstance.post(url, payload);
    return {
      placeId: resp.data.id,
      contactId: resp.data.contact?.id,
    };
  }

  // because there is no PUT for /api/v1/places
  async createContact(payload: PlacePayload): Promise<string> {
    const payloadWithPlace = {
      ...payload.contact,
      place: payload._id,
    };

    const url = `api/v1/people`;
    logger.info({ url }, 'axios.post');
    const resp = await this.axiosInstance.post(url, payloadWithPlace);
    return resp.data.id;
  }

  // Creates a person (contact) in an existing place
  async createPersonUnderPlace(placeId: string, attributes: Record<string, unknown>): Promise<string> {
    const url = `api/v1/people`;
    logger.info({ url }, 'axios.post');
    const resp = await this.axiosInstance.post(url, { ...attributes, place: placeId });
    return resp.data.id;
  }

  async updatePlace(payload: PlacePayload | string, contactId: string): Promise<any> {
    let doc: any;
    let placeId = '';
    if (typeof payload === 'string') {
      placeId = payload;
      doc = await this.getDoc(payload);
    } else {
      payload = payload as PlacePayload;
      placeId = payload._id;
      doc = await this.getDoc(payload._id);

      const payloadClone: any = _.cloneDeep(payload);
      delete payloadClone.contact;
      delete payloadClone.parent;
      Object.assign(doc, payloadClone);
    }

    const previousPrimaryContact = doc.contact?._id;
    Object.assign(doc, { contact: { _id: contactId } });
    doc.user_attribution ||= {};
    doc.user_attribution.previousPrimaryContacts ||= [];
    if (previousPrimaryContact) {
      doc.user_attribution.previousPrimaryContacts.push(previousPrimaryContact);
    }

    const putUrl = `medic/${placeId}`;
    logger.info({ url: putUrl }, 'axios.put');
    const resp = await this.axiosInstance.put(putUrl, doc);
    if (!resp.data.ok) {
      throw Error('response from chtApi.updatePlace was not OK');
    }

    return doc;
  }

  // Idempotent: a doc which is already gone (eg. the response to an earlier delete was lost) is not an error
  async deleteDoc(docId: string): Promise<void> {
    let doc: any;
    try {
      doc = await this.getDoc(docId);
    } catch (err: any) {
      if (err.response?.status === 404) {
        return;
      }
      throw err;
    }

    const deleteContactUrl = `medic/${doc._id}?rev=${doc._rev}`;
    logger.info({ url: deleteContactUrl }, 'axios.delete');
    try {
      const resp = await this.axiosInstance.delete(deleteContactUrl);
      if (!resp.data.ok) {
        throw Error('response from chtApi.deleteDoc was not OK');
      }
    } catch (err: any) {
      if (err.response?.status !== 404) {
        throw err;
      }
    }
  }

  async disableUser(username: string): Promise<void> {
    const url = `api/v1/users/${username}`;
    logger.info({ url }, 'axios.delete');
    return this.axiosInstance.delete(url);
  }

  async updateUser(userInfo: UserInfo): Promise<void> {
    const url = `api/v1/users/${userInfo.username}`;
    logger.info({ url }, 'axios.post');
    return this.axiosInstance.post(url, userInfo);
  }

  async countContactsUnderPlace(docId: string): Promise<number> {
    const url = `medic/_design/medic/_view/contacts_by_depth`;
    logger.info({ url }, 'axios.get');
    const resp = await this.axiosInstance.get(url, {
      params: {
        startkey: JSON.stringify([docId, 0]),
        endkey: JSON.stringify([docId, 20]),
        include_docs: false,
      },
    });

    return resp.data?.rows?.length || 0;
  }

  async createUser(user: UserPayload | OidcUserPayload): Promise<void> {
    const url = `api/v3/users`;
    logger.info({ url }, 'axios.post');
    const axiosRequestionConfig = {
      'axios-retry': { retries: 0 }, // upload-manager handles retries for this
    };
    await this.axiosInstance.post(url, user, axiosRequestionConfig);
  }

  async getParentAndSibling(parentId: string, contactType: ContactType): Promise<{ parent: any; sibling: any }> {
    const url = `medic/_design/medic/_view/contacts_by_depth`;
    logger.info({ url }, 'axios.get');
    const resp = await this.axiosInstance.get(url, {
      params: {
        keys: JSON.stringify([
          [parentId, 0],
          [parentId, 1]
        ]),
        include_docs: true,
      },
    });
    const docs = resp.data?.rows?.map((row: any) => row.doc) || [];
    const parentType = Config.getParentProperty(contactType).contact_type;
    const parent = docs.find((d: any) => d.contact_type === parentType);
    const sibling = docs.find((d: any) => d.contact_type === contactType.name);
    return { parent, sibling };
  }

  async getPlacesWithType(placeType: string): Promise<any[]> {
    const url = `medic/_design/medic-client/_view/contacts_by_type`;
    const params = {
      key: JSON.stringify([placeType]),
      include_docs: true,
      reduce: false
    };
    logger.info({ url, params }, 'axios.get');
    const resp = await this.axiosInstance.get(url, { params });
    return resp.data.rows.map((row: any) => row.doc);
  }

  async getDoc(id: string): Promise<any> {
    const url = `medic/${id}`;
    logger.info({ url }, 'axios.get');
    const resp = await this.axiosInstance.get(url);
    return resp.data;
  }

  async setDoc(id: string, doc: CouchDoc): Promise<void> {
    const url = `medic/${id}`;
    logger.info({ url }, 'axios.put');
    const resp = await this.axiosInstance.put(url, doc);
    if (!resp.data.ok) {
      throw Error('response from chtApi.updatePlace was not OK');
    }
  }

  async getUsersAtPlace(placeId: string): Promise<UserInfo[]> {
    const url = `api/v2/users?facility_id=${placeId}`;
    logger.info({ url }, 'axios.get');
    const resp = await this.axiosInstance.get(url);
    return resp.data?.map((doc: any): UserInfo => ({
      username: doc.username,
      place: doc.place,
      roles: doc.roles
    }));
  }

  async getUser(contactId: string): Promise<UserInfo | undefined> {
    const url = `api/v2/users?contact_id=${contactId}`;
    logger.info({ url }, 'axios.get');
    const resp = await this.axiosInstance.get(url);
    return resp.data?.map((doc: any): UserInfo => ({
      username: doc.username,
      place: doc.place,
      roles: doc.roles
    }))[0];
  }

  async lastSyncAtPlace(placeId: string): Promise<DateTime> {
    const userIds = await this.getUsersAtPlace(placeId);
    const usernames = userIds.map(userId => userId.username);
    const result = await this.getLastSyncForUsers(usernames);
    return result || DateTime.invalid('unknown');
  }

  private getLastSyncForUsers = async (usernames: string[]): Promise<DateTime | undefined> => {
    if (!usernames?.length) {
      return undefined;
    }

    const url = '/medic-logs/_all_docs';
    const keys = usernames.map(username => `connected-user-${username}`);
    const payload = {
      keys,
      include_docs: true,
    };

    logger.info({ url }, 'axios.post');
    const resp = await this.axiosInstance.post(url, payload);
    const timestamps = resp.data?.rows?.map((row: any) => row.doc?.timestamp);

    if (!timestamps?.length) {
      return undefined;
    }

    const maxTimestamp = Math.max(timestamps);
    return DateTime.fromMillis(maxTimestamp);
  };
}
