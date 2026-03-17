import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { Mytest } from "../target/types/mytest";
import {
  createMint,
  createAssociatedTokenAccount,
  mintTo,
  getAssociatedTokenAddress,
  TOKEN_PROGRAM_ID,
  ASSOCIATED_TOKEN_PROGRAM_ID,
} from "@solana/spl-token";
import { Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { expect } from "chai";

describe("mytest", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);

  const program = anchor.workspace.mytest as Program<Mytest>;

  const admin1 = Keypair.generate();
  const admin2 = Keypair.generate();
  const resolver = Keypair.generate();
  const initializer = Keypair.generate();
  const taker = Keypair.generate();

  let mint: PublicKey;
  let adminStatePda: PublicKey;
  let initializerAta: PublicKey;
  let takerAta: PublicKey;
  let admin1Ata: PublicKey;
  let admin2Ata: PublicKey;
  let resolverAta: PublicKey;
  let escrowSeedForApprove: number;
  let escrowSeedForDispute: number;

  const DECIMALS = 9;
  const INITIALIZER_AMOUNT = [100, 200, 300, 400, 500]; // 5 milestones
  const TOTAL_AMOUNT = 1500;

  before(async () => {
    const wallet = provider.wallet as anchor.Wallet & { payer: Keypair };
    const payer = wallet.payer ?? (wallet as any).keypair ?? wallet;
    const payerPubkey = payer.publicKey;

    // Airdrop SOL to all keypairs
    const airdropAmount = 10 * anchor.web3.LAMPORTS_PER_SOL;
    for (const kp of [admin1, admin2, resolver, initializer, taker]) {
      const sig = await provider.connection.requestAirdrop(
        kp.publicKey,
        airdropAmount
      );
      const latestBlockhash = await provider.connection.getLatestBlockhash();
      await provider.connection.confirmTransaction({
        signature: sig,
        ...latestBlockhash,
      });
    }

    // Create mint
    mint = await createMint(
      provider.connection,
      payer,
      payerPubkey,
      null,
      DECIMALS
    );

    // Create token accounts
    initializerAta = await getAssociatedTokenAddress(
      mint,
      initializer.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    takerAta = await getAssociatedTokenAddress(
      mint,
      taker.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    admin1Ata = await getAssociatedTokenAddress(
      mint,
      admin1.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    admin2Ata = await getAssociatedTokenAddress(
      mint,
      admin2.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    resolverAta = await getAssociatedTokenAddress(
      mint,
      resolver.publicKey,
      false,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    await createAssociatedTokenAccount(
      provider.connection,
      payer,
      mint,
      initializer.publicKey,
      undefined,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    await createAssociatedTokenAccount(
      provider.connection,
      payer,
      mint,
      taker.publicKey,
      undefined,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    await createAssociatedTokenAccount(
      provider.connection,
      payer,
      mint,
      admin1.publicKey,
      undefined,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    await createAssociatedTokenAccount(
      provider.connection,
      payer,
      mint,
      admin2.publicKey,
      undefined,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );
    await createAssociatedTokenAccount(
      provider.connection,
      payer,
      mint,
      resolver.publicKey,
      undefined,
      TOKEN_PROGRAM_ID,
      ASSOCIATED_TOKEN_PROGRAM_ID
    );

    // Mint tokens to initializer (4x for success + failure test escrows)
    await mintTo(
      provider.connection,
      payer,
      mint,
      initializerAta,
      payerPubkey,
      TOTAL_AMOUNT * 4 * 10 ** DECIMALS,
      undefined,
      undefined,
      TOKEN_PROGRAM_ID
    );

    // Derive admin state PDA
    [adminStatePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("state"), Buffer.from("admin")],
      program.programId
    );
  });

  it("init_admin: initializes admin state", async () => {
    await program.methods
      .initAdmin()
      .accounts({
        admin1: admin1.publicKey,
        admin2: admin2.publicKey,
        resolver: resolver.publicKey,
        adminState: adminStatePda,
        systemProgram: SystemProgram.programId,
        rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([admin1])
      .rpc();

    const adminState = await program.account.adminState.fetch(adminStatePda);
    expect(adminState.admin1.toBase58()).to.equal(admin1.publicKey.toBase58());
    expect(adminState.admin2.toBase58()).to.equal(admin2.publicKey.toBase58());
    expect(adminState.resolver.toBase58()).to.equal(resolver.publicKey.toBase58());
    expect(adminState.totalAmount.toNumber()).to.equal(0);
    expect(adminState.activeEscrow.toNumber()).to.equal(0);
  });

  it("initialize: creates escrow with milestones", async () => {
    escrowSeedForApprove = 100001; // Fixed seed for approve test
    const escrowSeed = escrowSeedForApprove;

    const seedBytes = Buffer.alloc(8);
    seedBytes.writeBigUint64LE(BigInt(escrowSeed));

    const [escrowStatePdaCorrect] = PublicKey.findProgramAddressSync(
      [Buffer.from("state"), seedBytes],
      program.programId
    );
    const [vaultPdaCorrect] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), seedBytes],
      program.programId
    );

    const initializerAmounts = INITIALIZER_AMOUNT.map((n) => new anchor.BN(n));
    await program.methods
      .initialize(new anchor.BN(escrowSeed), initializerAmounts)
      .accounts({
        initializer: initializer.publicKey,
        taker: taker.publicKey,
        adminState: adminStatePda,
        mint,
        vault: vaultPdaCorrect,
        initializerDepositTokenAccount: initializerAta,
        escrowState: escrowStatePdaCorrect,
        systemProgram: SystemProgram.programId,
        rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([initializer])
      .rpc();

    const escrowState = await program.account.escrowState.fetch(
      escrowStatePdaCorrect
    );
    expect(escrowState.initializerKey.toBase58()).to.equal(
      initializer.publicKey.toBase58()
    );
    expect(escrowState.taker.toBase58()).to.equal(taker.publicKey.toBase58());
    expect(escrowState.randomSeed.toNumber()).to.equal(escrowSeed);
    expect(escrowState.disputeStatus).to.be.false;
    expect(escrowState.refundStatus).to.be.false;

    const adminState = await program.account.adminState.fetch(adminStatePda);
    expect(adminState.totalAmount.toNumber()).to.equal(TOTAL_AMOUNT);
    expect(adminState.activeEscrow.toNumber()).to.equal(1);
  });

  it("approve: initializer approves milestone 0", async () => {
    const seedBytes = Buffer.alloc(8);
    seedBytes.writeBigUint64LE(BigInt(escrowSeedForApprove));

    const [escrowStatePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("state"), seedBytes],
      program.programId
    );
    const [vaultPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), seedBytes],
      program.programId
    );

    const [vaultAuthorityPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("authority")],
      program.programId
    );

    await program.methods
      .approve(new anchor.BN(0))
      .accounts({
        initializer: initializer.publicKey,
        takerTokenAccount: takerAta,
        admin1TokenAccount: admin1Ata,
        admin2TokenAccount: admin2Ata,
        escrowState: escrowStatePda,
        adminState: adminStatePda,
        vault: vaultPda,
        vaultAuthority: vaultAuthorityPda,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([initializer])
      .rpc();

    const escrowState = await program.account.escrowState.fetch(escrowStatePda);
    expect(escrowState.initializerAmount[0].toNumber()).to.equal(0);
    expect(escrowState.disputeStatus).to.be.false;
  });

  it("initialize (dispute): creates second escrow for dispute flow", async () => {
    escrowSeedForDispute = 100002;
    const seedBytes = Buffer.alloc(8);
    seedBytes.writeBigUint64LE(BigInt(escrowSeedForDispute));

    const [escrowStatePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("state"), seedBytes],
      program.programId
    );
    const [vaultPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), seedBytes],
      program.programId
    );

    const initializerAmounts = INITIALIZER_AMOUNT.map((n) => new anchor.BN(n));
    await program.methods
      .initialize(new anchor.BN(escrowSeedForDispute), initializerAmounts)
      .accounts({
        initializer: initializer.publicKey,
        taker: taker.publicKey,
        adminState: adminStatePda,
        mint,
        vault: vaultPda,
        initializerDepositTokenAccount: initializerAta,
        escrowState: escrowStatePda,
        systemProgram: SystemProgram.programId,
        rent: anchor.web3.SYSVAR_RENT_PUBKEY,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([initializer])
      .rpc();
  });

  it("dispute: initializer or taker can dispute", async () => {
    const seedBytes = Buffer.alloc(8);
    seedBytes.writeBigUint64LE(BigInt(escrowSeedForDispute));

    const [escrowStatePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("state"), seedBytes],
      program.programId
    );

    await program.methods
      .dispute()
      .accounts({
        disputor: initializer.publicKey,
        escrowState: escrowStatePda,
      })
      .signers([initializer])
      .rpc();

    const escrowState = await program.account.escrowState.fetch(escrowStatePda);
    expect(escrowState.disputeStatus).to.be.true;
  });

  it("resolve: resolver resolves disputed milestone", async () => {
    const seedBytes = Buffer.alloc(8);
    seedBytes.writeBigUint64LE(BigInt(escrowSeedForDispute));

    const [escrowStatePda] = PublicKey.findProgramAddressSync(
      [Buffer.from("state"), seedBytes],
      program.programId
    );
    const [vaultPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("vault"), seedBytes],
      program.programId
    );
    const [vaultAuthorityPda] = PublicKey.findProgramAddressSync(
      [Buffer.from("authority")],
      program.programId
    );

    await program.methods
      .resolve(new anchor.BN(0))
      .accounts({
        resolver: resolver.publicKey,
        takerTokenAccount: takerAta,
        admin1TokenAccount: admin1Ata,
        admin2TokenAccount: admin2Ata,
        resolverTokenAccount: resolverAta,
        escrowState: escrowStatePda,
        adminState: adminStatePda,
        vault: vaultPda,
        vaultAuthority: vaultAuthorityPda,
        tokenProgram: TOKEN_PROGRAM_ID,
      })
      .signers([resolver])
      .rpc();

    const escrowState = await program.account.escrowState.fetch(escrowStatePda);
    expect(escrowState.initializerAmount[0].toNumber()).to.equal(0);
  });

  it("set_fee: admin sets fees", async () => {
    await program.methods
      .setFee(new anchor.BN(2), new anchor.BN(1)) // 2% admin fee, 1% resolver fee
      .accounts({
        admin1: admin1.publicKey,
        adminState: adminStatePda,
      })
      .signers([admin1])
      .rpc();

    const adminState = await program.account.adminState.fetch(adminStatePda);
    expect(adminState.adminFee.toNumber()).to.equal(2);
    expect(adminState.resolverFee.toNumber()).to.equal(1);
  });

  it("change_admin: admin1 changes admin keys", async () => {
    const newAdmin1 = Keypair.generate();
    const newAdmin2 = Keypair.generate();
    const newResolver = Keypair.generate();

    await provider.connection.requestAirdrop(
      newAdmin1.publicKey,
      10 * anchor.web3.LAMPORTS_PER_SOL
    );
    await new Promise((r) => setTimeout(r, 1000));

    await program.methods
      .changeAdmin()
      .accounts({
        admin1: admin1.publicKey,
        newAdmin1: newAdmin1.publicKey,
        newAdmin2: newAdmin2.publicKey,
        newResolver: newResolver.publicKey,
        adminState: adminStatePda,
      })
      .signers([admin1])
      .rpc();

    const adminState = await program.account.adminState.fetch(adminStatePda);
    expect(adminState.admin1.toBase58()).to.equal(newAdmin1.publicKey.toBase58());
    expect(adminState.admin2.toBase58()).to.equal(newAdmin2.publicKey.toBase58());
    expect(adminState.resolver.toBase58()).to.equal(
      newResolver.publicKey.toBase58()
    );

    // Restore original admins for subsequent tests
    await program.methods
      .changeAdmin()
      .accounts({
        admin1: newAdmin1.publicKey,
        newAdmin1: admin1.publicKey,
        newAdmin2: admin2.publicKey,
        newResolver: resolver.publicKey,
        adminState: adminStatePda,
      })
      .signers([newAdmin1])
      .rpc();
  });

  describe("failure cases", () => {
    const escrowSeedForFailure = 100003;

    it("init_admin: fails when admin state already exists", async () => {
      try {
        await program.methods
          .initAdmin()
          .accounts({
            admin1: admin1.publicKey,
            admin2: admin2.publicKey,
            resolver: resolver.publicKey,
            adminState: adminStatePda,
            systemProgram: SystemProgram.programId,
            rent: anchor.web3.SYSVAR_RENT_PUBKEY,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([admin1])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        expect(err.message || err.toString()).to.satisfy(
          (msg: string) =>
            /already in use|AccountDidNotSerialize|account already exists|0x0/i.test(
              msg
            )
        );
      }
    });

    it("approve: fails when taker signs instead of initializer", async () => {
      const seedBytes = Buffer.alloc(8);
      seedBytes.writeBigUint64LE(BigInt(escrowSeedForApprove));

      const [escrowStatePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("state"), seedBytes],
        program.programId
      );
      const [vaultPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), seedBytes],
        program.programId
      );
      const [vaultAuthorityPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("authority")],
        program.programId
      );

      try {
        await program.methods
          .approve(new anchor.BN(1))
          .accounts({
            initializer: taker.publicKey,
            takerTokenAccount: takerAta,
            admin1TokenAccount: admin1Ata,
            admin2TokenAccount: admin2Ata,
            escrowState: escrowStatePda,
            adminState: adminStatePda,
            vault: vaultPda,
            vaultAuthority: vaultAuthorityPda,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([taker])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        const msg = err.message || err.toString();
        expect(
          /constraint|initializer|seeds|signer/i.test(msg),
          `Expected constraint error, got: ${msg}`
        ).to.be.true;
      }
    });

    it("approve: fails on already-paid milestone", async () => {
      const seedBytes = Buffer.alloc(8);
      seedBytes.writeBigUint64LE(BigInt(escrowSeedForApprove));

      const [escrowStatePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("state"), seedBytes],
        program.programId
      );
      const [vaultPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), seedBytes],
        program.programId
      );
      const [vaultAuthorityPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("authority")],
        program.programId
      );

      try {
        await program.methods
          .approve(new anchor.BN(0))
          .accounts({
            initializer: initializer.publicKey,
            takerTokenAccount: takerAta,
            admin1TokenAccount: admin1Ata,
            admin2TokenAccount: admin2Ata,
            escrowState: escrowStatePda,
            adminState: adminStatePda,
            vault: vaultPda,
            vaultAuthority: vaultAuthorityPda,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([initializer])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        const msg = err.message || err.toString();
        expect(/constraint|initializer_amount|failed/i.test(msg)).to.be.true;
      }
    });

    it("approve: fails on disputed escrow", async () => {
      const seedBytes = Buffer.alloc(8);
      seedBytes.writeBigUint64LE(BigInt(escrowSeedForFailure));

      const [escrowStatePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("state"), seedBytes],
        program.programId
      );
      const [vaultPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), seedBytes],
        program.programId
      );
      const [vaultAuthorityPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("authority")],
        program.programId
      );

      const initializerAmounts = INITIALIZER_AMOUNT.map((n) =>
        new anchor.BN(n)
      );
      await program.methods
        .initialize(new anchor.BN(escrowSeedForFailure), initializerAmounts)
        .accounts({
          initializer: initializer.publicKey,
          taker: taker.publicKey,
          adminState: adminStatePda,
          mint,
          vault: vaultPda,
          initializerDepositTokenAccount: initializerAta,
          escrowState: escrowStatePda,
          systemProgram: SystemProgram.programId,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([initializer])
        .rpc();

      await program.methods
        .dispute()
        .accounts({
          disputor: initializer.publicKey,
          escrowState: escrowStatePda,
        })
        .signers([initializer])
        .rpc();

      try {
        await program.methods
          .approve(new anchor.BN(0))
          .accounts({
            initializer: initializer.publicKey,
            takerTokenAccount: takerAta,
            admin1TokenAccount: admin1Ata,
            admin2TokenAccount: admin2Ata,
            escrowState: escrowStatePda,
            adminState: adminStatePda,
            vault: vaultPda,
            vaultAuthority: vaultAuthorityPda,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([initializer])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        const msg = err.message || err.toString();
        expect(/constraint|dispute|failed/i.test(msg)).to.be.true;
      }
    });

    it("dispute: fails when unauthorized party disputes", async () => {
      const escrowSeedUnauth = 100004;
      const seedBytes = Buffer.alloc(8);
      seedBytes.writeBigUint64LE(BigInt(escrowSeedUnauth));

      const [escrowStatePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("state"), seedBytes],
        program.programId
      );
      const [vaultPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), seedBytes],
        program.programId
      );

      const initializerAmounts = INITIALIZER_AMOUNT.map((n) =>
        new anchor.BN(n)
      );
      await program.methods
        .initialize(new anchor.BN(escrowSeedUnauth), initializerAmounts)
        .accounts({
          initializer: initializer.publicKey,
          taker: taker.publicKey,
          adminState: adminStatePda,
          mint,
          vault: vaultPda,
          initializerDepositTokenAccount: initializerAta,
          escrowState: escrowStatePda,
          systemProgram: SystemProgram.programId,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([initializer])
        .rpc();

      try {
        await program.methods
          .dispute()
          .accounts({
            disputor: admin1.publicKey,
            escrowState: escrowStatePda,
          })
          .signers([admin1])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        const msg = err.message || err.toString();
        expect(/constraint|initializer|taker|failed/i.test(msg)).to.be.true;
      }
    });

    it("set_fee: fails when non-admin1 signs", async () => {
      try {
        await program.methods
          .setFee(new anchor.BN(5), new anchor.BN(3))
          .accounts({
            admin1: admin2.publicKey,
            adminState: adminStatePda,
          })
          .signers([admin2])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        const msg = err.message || err.toString();
        expect(/constraint|admin|failed/i.test(msg)).to.be.true;
      }
    });

    it("change_admin: fails when non-admin1 signs", async () => {
      const newAdmin1 = Keypair.generate();
      const newAdmin2 = Keypair.generate();
      const newResolver = Keypair.generate();

      try {
        await program.methods
          .changeAdmin()
          .accounts({
            admin1: admin2.publicKey,
            newAdmin1: newAdmin1.publicKey,
            newAdmin2: newAdmin2.publicKey,
            newResolver: newResolver.publicKey,
            adminState: adminStatePda,
          })
          .signers([admin2])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        const msg = err.message || err.toString();
        expect(/constraint|admin|failed/i.test(msg)).to.be.true;
      }
    });

    it("resolve: fails when non-resolver signs", async () => {
      const seedBytes = Buffer.alloc(8);
      seedBytes.writeBigUint64LE(BigInt(escrowSeedForFailure));

      const [escrowStatePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("state"), seedBytes],
        program.programId
      );
      const [vaultPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), seedBytes],
        program.programId
      );
      const [vaultAuthorityPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("authority")],
        program.programId
      );

      try {
        await program.methods
          .resolve(new anchor.BN(0))
          .accounts({
            resolver: initializer.publicKey,
            takerTokenAccount: takerAta,
            admin1TokenAccount: admin1Ata,
            admin2TokenAccount: admin2Ata,
            resolverTokenAccount: resolverAta,
            escrowState: escrowStatePda,
            adminState: adminStatePda,
            vault: vaultPda,
            vaultAuthority: vaultAuthorityPda,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([initializer])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        const msg = err.message || err.toString();
        expect(/constraint|resolver|failed/i.test(msg)).to.be.true;
      }
    });

    it("refund: fails when initializer signs instead of taker", async () => {
      const escrowSeedRefund = 100005;
      const seedBytes = Buffer.alloc(8);
      seedBytes.writeBigUint64LE(BigInt(escrowSeedRefund));

      const [escrowStatePda] = PublicKey.findProgramAddressSync(
        [Buffer.from("state"), seedBytes],
        program.programId
      );
      const [vaultPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("vault"), seedBytes],
        program.programId
      );
      const [vaultAuthorityPda] = PublicKey.findProgramAddressSync(
        [Buffer.from("authority")],
        program.programId
      );

      const initializerAmounts = INITIALIZER_AMOUNT.map((n) =>
        new anchor.BN(n)
      );
      await program.methods
        .initialize(new anchor.BN(escrowSeedRefund), initializerAmounts)
        .accounts({
          initializer: initializer.publicKey,
          taker: taker.publicKey,
          adminState: adminStatePda,
          mint,
          vault: vaultPda,
          initializerDepositTokenAccount: initializerAta,
          escrowState: escrowStatePda,
          systemProgram: SystemProgram.programId,
          rent: anchor.web3.SYSVAR_RENT_PUBKEY,
          tokenProgram: TOKEN_PROGRAM_ID,
        })
        .signers([initializer])
        .rpc();

      try {
        await program.methods
          .refund()
          .accounts({
            taker: initializer.publicKey,
            initializerDepositTokenAccount: initializerAta,
            admin1TokenAccount: admin1Ata,
            admin2TokenAccount: admin2Ata,
            escrowState: escrowStatePda,
            adminState: adminStatePda,
            vault: vaultPda,
            vaultAuthority: vaultAuthorityPda,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .signers([initializer])
          .rpc();
        expect.fail("Should have thrown");
      } catch (err: any) {
        const msg = err.message || err.toString();
        expect(/constraint|taker|failed/i.test(msg)).to.be.true;
      }
    });
  });
});
