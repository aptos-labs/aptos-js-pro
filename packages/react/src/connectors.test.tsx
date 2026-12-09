// Copyright © Aptos
// SPDX-License-Identifier: Apache-2.0

import { PropsWithChildren } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { Account, Aptos, Network, SimpleTransaction } from "@aptos-labs/ts-sdk";
import {
  AccountInfo,
  AptosWalletAdapterProvider,
  NetworkInfo,
  useWallet,
  WalletContextState,
} from "@aptos-labs/wallet-adapter-react";
import { useWalletAdapterCore } from "./connectors.js";
import {
  convertWalletAdapterAccountToAccountInfo,
  convertWalletAdapterNetworkToNetworkInfo,
  convertWalletAdapterSignerToSigner,
} from "./utils/convert.js";
import { MissingRequiredArgumentError } from "./errors/index.js";

describe("wallet-adapter-react v10 integration", () => {
  it("integrates with AptosWalletAdapterProvider and useWallet", () => {
    const wrapper = ({ children }: PropsWithChildren) => (
      <AptosWalletAdapterProvider
        disableTelemetry
        dappConfig={{ network: Network.DEVNET }}
      >
        {children}
      </AptosWalletAdapterProvider>
    );

    const { result } = renderHook(
      () => {
        const wallet = useWallet();
        return useWalletAdapterCore({
          wallet,
          defaultNetwork: { network: Network.DEVNET },
        });
      },
      { wrapper },
    );

    expect(result.current.network).toEqual({ network: Network.DEVNET });
    expect(result.current.account).toBeUndefined();
    expect(result.current.signer?.type).toBe("adapter");
  });

  it("updates AptosJSProClient when wallet account and network change", () => {
    const account = Account.generate();
    const walletAccount = {
      address: account.accountAddress,
      publicKey: account.publicKey,
    } as unknown as AccountInfo;

    const initialWallet: Pick<
      WalletContextState,
      "network" | "account" | "signAndSubmitTransaction" | "signTransaction"
    > = {
      account: null,
      network: null,
      signAndSubmitTransaction: vi.fn(),
      signTransaction: vi.fn(),
    };

    const { result, rerender } = renderHook(
      ({ wallet }) =>
        useWalletAdapterCore({
          wallet,
          defaultNetwork: { network: Network.TESTNET },
        }),
      { initialProps: { wallet: initialWallet } },
    );

    expect(result.current.network).toEqual({ network: Network.TESTNET });
    expect(result.current.account).toBeUndefined();

    const updatedNetwork: NetworkInfo = {
      name: Network.DEVNET,
      chainId: 2,
    };

    rerender({
      wallet: {
        ...initialWallet,
        account: walletAccount,
        network: updatedNetwork,
      },
    });

    expect(result.current.network).toEqual({ network: Network.DEVNET });
    expect(result.current.account).toEqual({
      address: account.accountAddress,
      publicKey: account.publicKey,
    });
  });

  it("converts wallet-adapter network and account info", () => {
    expect(convertWalletAdapterNetworkToNetworkInfo(null)).toBeUndefined();
    expect(
      convertWalletAdapterNetworkToNetworkInfo({
        name: Network.MAINNET,
        chainId: 1,
      }),
    ).toEqual({ network: Network.MAINNET });
    expect(
      convertWalletAdapterNetworkToNetworkInfo({
        name: Network.CUSTOM,
        chainId: 4,
        url: "https://custom.aptos.node/v1",
      }),
    ).toMatchObject({
      network: Network.CUSTOM,
      nodeUrl: "https://custom.aptos.node/v1",
    });

    expect(convertWalletAdapterAccountToAccountInfo(null)).toBeUndefined();
    const account = Account.generate();
    const converted = convertWalletAdapterAccountToAccountInfo({
      address: account.accountAddress,
      publicKey: account.publicKey,
    } as unknown as AccountInfo);
    expect(converted).toEqual({
      address: account.accountAddress,
      publicKey: account.publicKey,
    });
  });

  it("converts wallet-adapter signer methods", async () => {
    expect(convertWalletAdapterSignerToSigner(null)).toBeUndefined();

    const mockAuthenticator = {} as Awaited<
      ReturnType<WalletContextState["signTransaction"]>
    >["authenticator"];
    const mockRawTransaction = new Uint8Array([1, 2, 3]);
    const signTransaction = vi.fn().mockResolvedValue({
      authenticator: mockAuthenticator,
      rawTransaction: mockRawTransaction,
    });
    const signAndSubmitTransaction = vi.fn().mockResolvedValue({
      hash: "0xabc",
    });

    const signer = convertWalletAdapterSignerToSigner({
      signTransaction,
      signAndSubmitTransaction,
    });

    expect(signer?.type).toBe("adapter");
    if (signer?.type !== "adapter") {
      throw new Error("Expected adapter signer");
    }

    const mockTransaction = {} as SimpleTransaction;
    const mockSubmitSimple = vi.fn().mockResolvedValue({ hash: "0x123" });
    const mockGetTxByHash = vi.fn().mockResolvedValue({ hash: "0xabc" });
    const mockAptos = {
      transaction: { submit: { simple: mockSubmitSimple } },
      getTransactionByHash: mockGetTxByHash,
    } as unknown as Aptos;

    const signed = await signer.signTransaction({
      aptos: mockAptos,
      transaction: mockTransaction,
    });
    expect(signTransaction).toHaveBeenCalledWith({
      transactionOrPayload: mockTransaction,
    });
    expect(signed).toEqual({
      authenticator: mockAuthenticator,
      rawTransaction: mockRawTransaction,
    });

    const txResult = await signer.signAndSubmitTransaction({
      aptos: mockAptos,
      transaction: mockTransaction,
    });
    expect(mockSubmitSimple).toHaveBeenCalledWith({
      senderAuthenticator: mockAuthenticator,
      transaction: mockTransaction,
    });
    expect(txResult).toEqual({ hash: "0x123" });

    const payload = {
      data: {
        function: "0x1::aptos_account::transfer" as const,
        functionArguments: ["0x1", 100],
      },
    };
    const payloadResult = await signer.signAndSubmitTransaction({
      aptos: mockAptos,
      payload,
    });
    expect(signAndSubmitTransaction).toHaveBeenCalledWith(payload);
    expect(mockGetTxByHash).toHaveBeenCalledWith({ transactionHash: "0xabc" });
    expect(payloadResult).toEqual({ hash: "0xabc" });

    await expect(
      signer.signAndSubmitTransaction({ aptos: mockAptos }),
    ).rejects.toThrow(MissingRequiredArgumentError);
  });
});
