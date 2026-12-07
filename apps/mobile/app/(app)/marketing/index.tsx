import React from 'react';
import { Redirect } from 'expo-router';

export default function MarketingRootRedirect() {
  return <Redirect href="/marketing/equipment" />;
}
